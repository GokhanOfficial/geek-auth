package server

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"path"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"geek-auth/internal/config"
	"geek-auth/internal/ory"
)

type object = map[string]any
type server struct {
	cfg    config.Config
	ory    *ory.Client
	log    *slog.Logger
	key    [32]byte
	health struct {
		sync.Mutex
		until  time.Time
		status int
		result object
	}
}

func New(c config.Config, log *slog.Logger, dist fs.FS) http.Handler {
	s := &server{cfg: c, ory: ory.New(c.KratosInternalURL, c.KratosAdminURL, c.HydraAdminURL), log: log}
	rand.Read(s.key[:])
	r := chi.NewRouter()
	r.Use(s.observe)
	r.Get("/livez", func(w http.ResponseWriter, r *http.Request) { respond(w, 200, object{"status": "ok"}) })
	r.Get("/healthz", s.ready)
	r.Get("/api/config", func(w http.ResponseWriter, r *http.Request) {
		respond(w, 200, object{"brand_name": c.Brand, "public_url": c.PublicURL, "kratos_public_url": c.KratosPublicURL})
	})
	r.Get("/api/me", func(w http.ResponseWriter, r *http.Request) {
		session, err := s.session(r)
		if err != nil {
			fail(w, err)
			return
		}
		i := session.Identity
		if i.Metadata == nil {
			i.Metadata = object{}
		}
		if i.Traits == nil {
			i.Traits = object{}
		}
		respond(w, 200, object{
			"session": object{"id": session.ID, "aal": session.AAL, "authenticated_at": session.AuthenticatedAt, "expires_at": session.ExpiresAt, "methods": session.Methods()},
			"identity": struct {
				ory.Profile
				ID       string `json:"id"`
				Verified bool   `json:"email_verified"`
			}{i.Profile(), i.ID, i.Verified()},
			"traits": i.Traits, "metadata_public": i.Metadata, "apps": i.Apps(), "role": i.Role(), "is_admin": i.Role() == c.AdminRole,
		})
	})
	s.bridgeRoutes(r)
	s.adminRoutes(r)
	r.NotFound(spa(dist))
	r.MethodNotAllowed(func(w http.ResponseWriter, r *http.Request) { fail(w, notFound) })
	return r
}

func (s *server) session(r *http.Request) (ory.Session, error) {
	return s.ory.Whoami(r.Context(), r.Header.Values("Cookie"))
}

type problem struct {
	status        int
	code, message string
}

func (p problem) Error() string { return p.code }

var (
	notFound    = problem{404, "not_found", "Resource not found."}
	invalid     = problem{400, "invalid_request", "Invalid request."}
	validation  = problem{400, "validation_failed", "Invalid field value."}
	unavailable = problem{503, "upstream_unavailable", "Service temporarily unavailable."}
)

func classify(err error) problem {
	if p, ok := err.(problem); ok {
		return p
	}
	switch err {
	case ory.Status(401):
		return problem{401, "unauthenticated", "Sign in required."}
	case ory.ErrAAL2:
		return problem{403, "aal2_required", "Second factor required."}
	case ory.ErrExpired:
		return problem{410, "challenge_expired", "Challenge expired."}
	case ory.Status(404):
		return notFound
	case ory.Status(409):
		return problem{409, "conflict", "Resource already exists."}
	case ory.Status(400), ory.Status(422):
		return validation
	case ory.ErrUnavailable, ory.Status(503), ory.Status(504):
		return unavailable
	}
	return problem{502, "upstream_error", "Unexpected service response."}
}

func fail(w http.ResponseWriter, err error) {
	p := classify(err)
	respond(w, p.status, object{"error": object{"code": p.code, "message": p.message}})
}

func respond(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if status != 204 {
		json.NewEncoder(w).Encode(v)
	}
}

func (s *server) observe(next http.Handler) http.Handler {
	csp := "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' " + config.Origin(s.cfg.KratosPublicURL) + "; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		id := rand.Text()
		h := w.Header()
		h.Set("X-Request-ID", id)
		h.Set("Content-Security-Policy", csp)
		h.Set("X-Frame-Options", "DENY")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)")
		if strings.HasPrefix(config.Origin(s.cfg.PublicURL), "https://") {
			h.Set("Strict-Transport-Security", "max-age=31536000")
		}
		ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
		defer func() {
			if recover() != nil {
				s.log.Error("panic", "request_id", id)
				if ww.Status() == 0 {
					fail(ww, problem{500, "internal_error", "Internal error."})
				}
			}
			// Route templates exclude credentials in client IDs and arbitrary paths.
			route := chi.RouteContext(r.Context()).RoutePattern()
			if route == "" {
				route = "/*"
			}
			s.log.Info("request", "request_id", id, "method", r.Method, "path", route, "status", ww.Status(), "duration_ms", time.Since(started).Milliseconds())
		}()
		next.ServeHTTP(ww, r)
	})
}

func (s *server) ready(w http.ResponseWriter, r *http.Request) {
	h := &s.health
	h.Lock()
	if time.Now().After(h.until) {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 2*time.Second)
		defer cancel()
		checks := map[string]string{}
		ch := make(chan string, 2)
		for _, service := range []string{"kratos", "hydra"} {
			go func() {
				if s.ory.Ready(ctx, service) {
					ch <- service
				} else {
					ch <- ""
				}
			}()
			checks[service] = "unavailable"
		}
		status := "ok"
		h.status = 200
		for range 2 {
			if name := <-ch; name != "" {
				checks[name] = "ok"
			} else {
				status = "degraded"
				h.status = 503
			}
		}
		h.result = object{"status": status, "checks": checks}
		h.until = time.Now().Add(5 * time.Second)
	}
	status, result := h.status, h.result
	h.Unlock()
	respond(w, status, result)
}

func spa(dist fs.FS) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, "/")
		top, _, _ := strings.Cut(name, "/")
		if top == "api" {
			fail(w, notFound)
			return
		}
		if top == "hydra" || r.Method != "GET" && r.Method != "HEAD" || strings.Contains("/"+name, "/.") || strings.Contains(name, "\\") {
			http.NotFound(w, r)
			return
		}
		asset := top == "assets"
		if !asset && path.Ext(name) == "" {
			name = "index.html"
		}
		if !fs.ValidPath(name) {
			http.NotFound(w, r)
			return
		}
		file, err := dist.Open(name)
		if err != nil {
			if name == "index.html" {
				http.Error(w, "Frontend not built. Build the web application first.", 503)
			} else {
				http.NotFound(w, r)
			}
			return
		}
		defer file.Close()
		info, err := file.Stat()
		reader, ok := file.(io.ReadSeeker)
		if err != nil || !info.Mode().IsRegular() || !ok {
			http.NotFound(w, r)
			return
		}
		if asset {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		http.ServeContent(w, r, name, info.ModTime(), reader)
	}
}
