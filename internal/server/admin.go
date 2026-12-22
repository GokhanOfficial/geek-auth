package server

import (
	"context"
	"crypto/sha256"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"

	"geek-auth/internal/ory"
)

type adminRequest struct {
	*http.Request
	actor, id string
}
type adminHandler func(*adminRequest) (object, error)

var uuid = regexp.MustCompile(`^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$`)

func validClientID(v string) bool {
	return v != "" && len(v) <= 255 && utf8.ValidString(v) && v != "." && v != ".." && !strings.ContainsAny(v, "/\\%") && strings.IndexFunc(v, unicode.IsControl) < 0
}

func (s *server) adminRoutes(r chi.Router) {
	const users = "/api/admin/users"
	const clients = "/api/admin/clients"
	r.Get(users, s.admin(s.listUsers))
	r.Post(users, s.admin(s.createUser))
	r.Get(users+"/{id}", s.admin(s.getUser))
	r.Patch(users+"/{id}", s.admin(s.patchUser))
	r.Delete(users+"/{id}", s.admin(s.deleteUser))
	r.Delete(users+"/{id}/sessions", s.admin(s.deleteSessions))
	r.Post(users+"/{id}/recovery", s.admin(s.userRecovery))
	r.Get(clients, s.admin(s.listClients))
	r.Post(clients, s.admin(s.writeClient))
	r.Get(clients+"/{id}", s.admin(s.getClient))
	r.Patch(clients+"/{id}", s.admin(s.writeClient))
	r.Delete(clients+"/{id}", s.admin(s.deleteClient))
}

func auditID(id string) string {
	if strings.ContainsAny(id, "@?#") || !validClientID(id) && id != "" {
		return fmt.Sprintf("sha256:%x", sha256.Sum256([]byte(id)))
	}
	return id
}

func (s *server) admin(fn adminHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		a := &adminRequest{Request: r}
		pattern := chi.RouteContext(r.Context()).RoutePattern()
		outcome := "failure"
		if r.Method != "GET" {
			defer func() {
				s.log.Info("audit", "request_id", w.Header().Get("X-Request-ID"), "actor_id", auditID(a.actor), "action", r.Method+" "+pattern, "target_id", auditID(a.id), "outcome", outcome)
			}()
		}
		session, err := s.session(r)
		a.actor = session.Identity.ID
		if err == nil && session.Identity.Role() != s.cfg.AdminRole {
			err = problem{403, "forbidden", "Administrator role required."}
		}
		if err == nil && r.Method != "GET" {
			err = s.checkOrigin(r)
		}
		if err == nil && strings.Contains(pattern, "{id}") {
			// Chi uses RawPath when present. Decode the path segment exactly once.
			a.id = chi.URLParam(r, "id")
			if r.URL.RawPath != "" {
				a.id, err = url.PathUnescape(a.id)
				if err != nil {
					err = invalid
				}
			}
			if strings.HasPrefix(pattern, "/api/admin/users") {
				if !uuid.MatchString(a.id) {
					err = validation
				}
				a.id = strings.ToLower(a.id)
			} else if !validClientID(a.id) {
				err = validation
			}
		}
		if err == nil && (r.Method == "DELETE" || strings.HasSuffix(pattern, "/recovery")) {
			_, err = readFields(r, nil)
		}
		if err != nil {
			outcome = classify(err).code
			fail(w, err)
			return
		}
		result, err := fn(a)
		if err != nil {
			if err == ory.Status(401) {
				err = ory.ErrInvalidResponse
			}
			outcome = classify(err).code
			fail(w, err)
			return
		}
		outcome = "success"
		if warnings, _ := result["warnings"].([]string); len(warnings) > 0 {
			outcome = "partial"
		}
		status := 200
		if result == nil {
			status = 204
		} else if r.Method == "POST" && !strings.HasSuffix(pattern, "/recovery") {
			status = 201
		}
		respond(w, status, result)
	}
}

func pagination(r *http.Request) (url.Values, error) {
	q := url.Values{}
	if size := r.URL.Query().Get("page_size"); size != "" {
		n, err := strconv.Atoi(size)
		if err != nil || n < 1 || n > 250 {
			return nil, validation
		}
		q.Set("page_size", strconv.Itoa(n))
	}
	if token := r.URL.Query().Get("page_token"); token != "" {
		if len(token) > 1024 {
			return nil, validation
		}
		q.Set("page_token", token)
	}
	return q, nil
}

// Finish revocations even when the browser disconnects after the primary write.
func (s *server) revoke(a *adminRequest, kratos bool) []string {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(a.Context()), 16*time.Second)
	defer cancel()
	warnings := []string{}
	if kratos && s.ory.RevokeSessions(ctx, a.id) != nil {
		warnings = append(warnings, "kratos_revoke_failed")
	}
	if !s.ory.RevokeSubject(ctx, a.id) {
		warnings = append(warnings, "hydra_revoke_failed")
	}
	return warnings
}
