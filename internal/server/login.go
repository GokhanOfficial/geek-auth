package server

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"geek-auth/internal/config"
	"geek-auth/internal/ory"
)

type loginPolicy struct {
	force, silent bool
	maxAge        *time.Duration
}

func loginRequirements(raw string) (loginPolicy, error) {
	if config.Origin(raw) == "" {
		return loginPolicy{}, ory.ErrInvalidResponse
	}
	u, _ := url.Parse(raw)
	q, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		return loginPolicy{}, ory.ErrInvalidResponse
	}
	// Hydra reports only the URL. Parameters inside a request object, or in the
	// body of a POST authorization request (then client_id is missing too), are
	// invisible here and may ask for a fresh login, so assume that they do.
	p := loginPolicy{force: q.Has("request") || q.Has("request_uri") || !q.Has("client_id")}
	for _, param := range q["prompt"] {
		for _, v := range strings.Fields(param) {
			switch v {
			case "login":
				p.force = true
			case "none":
				p.silent = true
			}
		}
	}
	if q.Has("max_age") {
		n, err := strconv.ParseUint(q.Get("max_age"), 10, 63)
		d := time.Duration(-1)
		if err == nil && len(q["max_age"]) == 1 && n <= uint64((1<<63-1)/time.Second) {
			d = time.Duration(n) * time.Second
		}
		p.maxAge = &d
	}
	return p, nil
}

func (s *server) login(w http.ResponseWriter, r *http.Request, ch ory.Challenge, token string, browser bool) (string, error) {
	p, err := loginRequirements(ch.RequestURL)
	if err != nil {
		return "", err
	}
	ctx := r.Context()
	session, err := s.session(r)
	if err != nil && err != ory.Status(401) && err != ory.ErrAAL2 {
		return "", err
	}
	now := time.Now()
	base := "/login?login_challenge=" + url.QueryEscape(token)
	// Exceeding max_age demands one new login for this request, exactly like
	// prompt=login. The proof then satisfies it: comparing ages again would make
	// max_age=0 impossible to complete.
	p.force = p.force || p.maxAge != nil && (*p.maxAge < 0 || now.Sub(session.AuthenticatedAt) > *p.maxAge)
	var proof *http.Cookie
	if p.force {
		var valid bool
		proof, valid = s.reauthCookie(r, token, now, session.AuthenticatedAt)
		if !valid && browser && !p.silent {
			http.SetCookie(w, proof)
		}
		p.force = !valid
	}
	if err == nil && ch.Skip && ch.Subject != session.Identity.ID {
		if ch.SessionID == "" {
			return "", ory.ErrInvalidResponse
		}
		return ch.RequestURL, s.ory.RevokeLogin(ctx, ch.SessionID)
	}
	if err != nil || p.force {
		if p.silent {
			return s.ory.Decide(ctx, "login", "reject", token, object{"error": "login_required"})
		}
		if !browser {
			if err != nil {
				return "", err
			}
			return "", problem{403, "reauth_required", "Fresh authentication required."}
		}
		if err == ory.ErrAAL2 {
			return base + "&aal=aal2", nil
		}
		if err == ory.Status(401) {
			return base, nil
		}
		return base + "&refresh=true", nil
	}
	if !session.ExpiresAt.After(now) {
		return "", ory.Status(401)
	}
	location, err := s.ory.Decide(ctx, "login", "accept", token, object{
		"subject": session.Identity.ID, "remember": true, "remember_for": max(1, int64(session.ExpiresAt.Sub(now)/time.Second)),
		"acr": session.AAL, "amr": session.Methods(), "identity_provider_session_id": session.ID,
	})
	if err == nil && proof != nil {
		proof.MaxAge = -1
		proof.Value = ""
		http.SetCookie(w, proof)
	}
	return location, err
}

// Each tab has its own challenge. Sign the full nanosecond timestamp so
// a session established earlier in the very same second cannot pass.
func (s *server) reauthCookie(r *http.Request, token string, now, auth time.Time) (*http.Cookie, bool) {
	const ttl = 10 * time.Minute
	hash := sha256.Sum256([]byte(token))
	enc := base64.RawURLEncoding.Strict()
	cookie := &http.Cookie{Name: "reauth_" + enc.EncodeToString(hash[:]), Path: "/", HttpOnly: true, Secure: strings.HasPrefix(config.Origin(s.cfg.PublicURL), "https://"), SameSite: http.SameSiteLaxMode, MaxAge: int(ttl.Seconds())}
	sign := func(stamp []byte) []byte {
		mac := hmac.New(sha256.New, s.key[:])
		mac.Write(hash[:])
		mac.Write(stamp)
		return mac.Sum(nil)
	}
	if old, err := r.Cookie(cookie.Name); err == nil {
		data, err := enc.DecodeString(old.Value)
		if err == nil && len(data) == 8+sha256.Size && hmac.Equal(data[8:], sign(data[:8])) {
			issued := time.Unix(0, int64(binary.BigEndian.Uint64(data[:8])))
			if !issued.After(now) && now.Sub(issued) < ttl {
				cookie.Value = old.Value
				cookie.MaxAge = max(1, int((ttl-now.Sub(issued))/time.Second))
				return cookie, !auth.Before(issued)
			}
		}
	}
	stamp := binary.BigEndian.AppendUint64(nil, uint64(now.UnixNano()))
	cookie.Value = enc.EncodeToString(append(stamp, sign(stamp)...))
	return cookie, false
}
