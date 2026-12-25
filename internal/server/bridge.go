package server

import (
	"net/http"
	"net/url"
	"slices"
	"strings"
	"unicode"

	"github.com/go-chi/chi/v5"

	"geek-auth/internal/config"
	"geek-auth/internal/ory"
)

var invalidChallenge = problem{400, "invalid_challenge", "Missing or invalid challenge."}

func (s *server) bridgeRoutes(r chi.Router) {
	r.Get("/hydra/login", s.bridge("login"))
	r.Get("/hydra/consent", s.bridge("consent"))
	r.Get("/hydra/logout", s.bridge("logout"))
	r.Get("/api/hydra/login", s.bridge("login"))
	r.Post("/api/hydra/login/complete", s.bridge("login"))
	r.Get("/api/hydra/consent", s.bridge("consent"))
	r.Post("/api/hydra/consent", s.bridge("consent"))
	r.Get("/api/hydra/logout", s.bridge("logout"))
	r.Post("/api/hydra/logout", s.bridge("logout"))
}

func (s *server) bridge(kind string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		browser := strings.HasPrefix(r.URL.Path, "/hydra/")
		w.Header().Set("Cache-Control", "no-store")
		result, err := s.handleChallenge(w, r, kind, browser)
		if !browser {
			if err != nil {
				fail(w, err)
				return
			}
			respond(w, 200, result)
			return
		}
		location, _ := result["redirect_to"].(string)
		if err != nil || location == "" {
			code := classify(err).code
			if code != "challenge_expired" && code != "invalid_challenge" {
				code = "upstream_unavailable"
			}
			location = "/error?code=" + code
		}
		w.Header().Set("Location", location)
		w.WriteHeader(302)
	}
}

func (s *server) handleChallenge(w http.ResponseWriter, r *http.Request, kind string, browser bool) (object, error) {
	var token, action string
	var remember bool
	field := kind + "_challenge"
	if r.Method == "POST" {
		if err := s.checkOrigin(r); err != nil {
			return nil, err
		}
		allowed := object{field: &token}
		if kind == "consent" {
			allowed["action"] = &action
			allowed["remember"] = &remember
		}
		if _, err := readFields(r, allowed); err != nil {
			return nil, err
		}
		if kind == "consent" && action != "accept" && action != "reject" {
			return nil, invalid
		}
	} else if vals := r.URL.Query()[field]; len(vals) == 1 {
		token = vals[0]
	}
	if len(token) > 16<<10 || strings.TrimSpace(token) == "" {
		return nil, invalidChallenge
	}
	ctx := r.Context()
	ch, err := s.ory.Challenge(ctx, kind, token)
	if err != nil {
		return nil, err
	}
	badge := kind == "login" && !browser && r.Method == "GET"
	if (badge || kind == "consent") && ch.Client.ID == "" {
		return nil, ory.ErrInvalidResponse
	}
	if badge {
		return object{"client": clientBadge(ch, false)}, nil
	}
	var location string
	switch kind {
	case "login":
		location, err = s.login(w, r, ch, token, browser)
	case "consent":
		session, sessionErr := s.session(r)
		if sessionErr != nil && sessionErr != ory.Status(401) && sessionErr != ory.ErrAAL2 {
			return nil, sessionErr
		}
		if sessionErr != nil || session.Identity.ID != ch.Subject {
			if !browser {
				if sessionErr != nil {
					return nil, sessionErr
				}
				return nil, problem{403, "subject_mismatch", "Session does not belong to this subject."}
			}
			location, err = s.ory.Decide(ctx, kind, "reject", token, object{"error": "login_required"})
		} else if !browser && r.Method == "GET" {
			return object{"client": clientBadge(ch, true), "scopes": ch.Scopes, "identity": session.Identity.Profile()}, nil
		} else if browser && !ch.Skip && !s.cfg.Trusted(ch.Client.ID) {
			location = "/consent?consent_challenge=" + url.QueryEscape(token)
		} else if action == "reject" {
			location, err = s.ory.Decide(ctx, kind, "reject", token, object{"error": "access_denied"})
		} else {
			location, err = s.ory.Decide(ctx, kind, "accept", token, object{
				"grant_scope": ch.Scopes, "grant_access_token_audience": ch.Audience, "remember": remember,
				"session": object{"id_token": claims(session.Identity, ch.Scopes)},
			})
		}
	case "logout":
		session, sessionErr := s.session(r)
		if sessionErr != nil && sessionErr != ory.Status(401) && sessionErr != ory.ErrAAL2 {
			return nil, sessionErr
		}
		// Any site can send the browser to Hydra's logout address. Only a signed ID
		// token of this very user proves that an app of theirs asked for it.
		genuine := ch.RPInitiated && ch.Client.ID != "" &&
			(sessionErr == ory.Status(401) || sessionErr == nil && session.Identity.ID == ch.Subject)
		if browser && !genuine {
			return object{"redirect_to": "/logout?logout_challenge=" + url.QueryEscape(token)}, nil
		}
		if r.Method == "GET" && !browser {
			if sessionErr != nil {
				return object{"identity": nil}, nil
			}
			return object{"identity": session.Identity.Profile()}, nil
		}
		location, err = s.ory.Decide(ctx, kind, "accept", token, nil)
		if err == nil && sessionErr == nil && s.ory.RevokeSession(ctx, session.ID) != nil {
			s.log.Warn("Kratos logout failed")
		}
	}
	return object{"redirect_to": location}, err
}

func clientBadge(ch ory.Challenge, consent bool) object {
	c := ch.Client
	safe := func(v string) string {
		if config.Origin(v) == "" {
			return ""
		}
		return v
	}
	if c.Name = displayName(c.Name); c.Name == "" {
		c.Name = displayName(c.ID)
	}
	b := object{"id": c.ID, "name": c.Name, "uri": safe(c.URI)}
	if consent {
		b["policy_uri"] = safe(c.Policy)
		b["tos_uri"] = safe(c.Terms)
	}
	return b
}

// displayName makes a client-chosen name safe to show in a heading: no control,
// bidirectional or other invisible characters, and a bounded length.
func displayName(v string) string {
	name := []rune(strings.Join(strings.Fields(strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) {
			return ' '
		}
		if !unicode.IsPrint(r) {
			return -1
		}
		return r
	}, v)), " "))
	if len(name) > 80 {
		return string(name[:79]) + "…"
	}
	return string(name)
}

func claims(i ory.Identity, scopes []string) object {
	p := i.Profile()
	out := object{"apps": i.Apps()}
	if role := i.Role(); role != "" {
		out["role"] = role
	}
	if slices.Contains(scopes, "email") {
		out["email"] = p.Email
		out["email_verified"] = i.Verified()
	}
	if slices.Contains(scopes, "profile") {
		out["preferred_username"] = p.Username
		out["name"] = p.Name
	}
	return out
}
