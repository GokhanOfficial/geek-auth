package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"geek-auth/internal/config"
)

const (
	origin        = "https://auth.example.com"
	actor         = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
	target        = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
	sid           = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
	who           = "GET /sessions/whoami"
	login         = "GET /admin/oauth2/auth/requests/login"
	consent       = "GET /admin/oauth2/auth/requests/consent"
	logout        = "GET /admin/oauth2/auth/requests/logout"
	acceptLogin   = "PUT /admin/oauth2/auth/requests/login/accept"
	acceptConsent = "PUT /admin/oauth2/auth/requests/consent/accept"
	revokeLogin   = "DELETE /admin/oauth2/auth/sessions/login"
	revokeConsent = "DELETE /admin/oauth2/auth/sessions/consent"
	redirect      = `{"redirect_to":"https://id.example.com/continue"}`
	pending       = `{"error":{"id":"session_aal2_required"}}`
)

type reply struct {
	status     int
	body, link string
}
type call struct {
	route, body string
	q           url.Values
}
type fixture struct {
	t       *testing.T
	cfg     config.Config
	handler http.Handler
	logs    bytes.Buffer
	mu      sync.Mutex
	replies map[string][]reply
	calls   []call
}

func setup(t *testing.T) *fixture {
	f := &fixture{t: t, replies: map[string][]reply{}}
	upstream := func(kratos bool) string {
		s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			b, _ := io.ReadAll(r.Body)
			key := r.Method + " " + r.URL.Path
			if strings.HasPrefix(r.URL.Path, "/admin/clients") || strings.HasPrefix(r.URL.Path, "/admin/oauth2/") {
				if kratos {
					t.Error("wrong upstream", key)
				}
			} else if !kratos && r.URL.Path != "/health/ready" {
				t.Error("wrong upstream", key)
			}
			if r.Header.Get("Authorization") != "" || r.Header.Get("X-Session-Token") != "" || r.Header.Get("Origin") != "" || key != who && r.Header.Get("Cookie") != "" {
				t.Error("leaked credential or Origin", key)
			}
			if key == who && !strings.Contains(r.Header.Get("Cookie"), "session=fake-cookie") {
				t.Error("missing cookie")
			}
			f.mu.Lock()
			defer f.mu.Unlock()
			f.calls = append(f.calls, call{key, string(b), r.URL.Query()})
			queue := f.replies[key]
			if len(queue) == 0 {
				t.Errorf("unexpected upstream %s", key)
				w.WriteHeader(500)
				return
			}
			a := queue[0]
			f.replies[key] = queue[1:]
			w.Header().Set("Link", a.link)
			w.WriteHeader(a.status)
			io.WriteString(w, a.body)
		}))
		t.Cleanup(s.Close)
		return s.URL
	}
	k := upstream(true)
	f.cfg = config.Config{PublicURL: origin, KratosPublicURL: "https://id.example.com/path", KratosInternalURL: k, KratosAdminURL: k, HydraAdminURL: upstream(false), AdminRole: "owner", TrustedClients: map[string]bool{"trusted": true}}
	f.handler = New(f.cfg, slog.New(slog.NewJSONHandler(&f.logs, nil)), fstest.MapFS{"index.html": {Data: []byte("portal")}, "assets/app.js": {Data: []byte("script")}, ".env": {Data: []byte("private")}})
	t.Cleanup(func() {
		f.mu.Lock()
		defer f.mu.Unlock()
		for k, v := range f.replies {
			if len(v) > 0 {
				t.Errorf("%d missing calls to %s", len(v), k)
			}
		}
	})
	return f
}

func (f *fixture) queue(key string, status int, body string, link ...string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.replies[key] = append(f.replies[key], reply{status, body, strings.Join(link, ", ")})
}

func (f *fixture) one(route string) call {
	f.t.Helper()
	f.mu.Lock()
	defer f.mu.Unlock()
	var found []call
	for _, c := range f.calls {
		if c.route == route {
			found = append(found, c)
		}
	}
	if len(found) != 1 {
		f.t.Fatalf("got %d calls for %s", len(found), route)
	}
	return found[0]
}

func (f *fixture) request(method, path, body string, want int, options ...func(*http.Request)) *httptest.ResponseRecorder {
	f.t.Helper()
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Origin", origin)
	r.Header.Set("Cookie", "session=fake-cookie")
	r.Header.Set("Authorization", "Bearer private-auth")
	r.Header.Set("X-Session-Token", "private-token")
	r.Header.Set("Content-Type", "application/json; charset=utf-8")
	for _, fn := range options {
		fn(r)
	}
	w := httptest.NewRecorder()
	f.handler.ServeHTTP(w, r)
	if w.Code != want {
		f.t.Fatalf("%s %s: %d want %d, %s", method, path, w.Code, want, w.Body)
	}
	if w.Header().Get("X-Frame-Options") != "DENY" || w.Header().Get("Strict-Transport-Security") != "max-age=31536000" || !strings.Contains(w.Header().Get("Content-Security-Policy"), "connect-src 'self' https://id.example.com;") {
		f.t.Fatal(w.Header())
	}
	if strings.HasPrefix(path, "/api/") && want != 204 && (w.Header().Get("Cache-Control") != "no-store" || !strings.HasPrefix(w.Header().Get("Content-Type"), "application/json")) {
		f.t.Fatal(w.Header())
	}
	return w
}

func expect(t *testing.T, got, want string) {
	t.Helper()
	if !strings.Contains(got, want) {
		t.Fatalf("missing %q in %s", want, got)
	}
}

func equalJSON(t *testing.T, got, want string) {
	t.Helper()
	var a, b any
	if json.Unmarshal([]byte(got), &a) != nil || json.Unmarshal([]byte(want), &b) != nil || !reflect.DeepEqual(a, b) {
		t.Fatalf("got %s want %s", got, want)
	}
}

func identity(id, role string) string {
	return fmt.Sprintf(`{"id":%q,"state":"active","traits":{"email":"ada@example.com","name":{"first":"Ada","last":"Example"}},"verifiable_addresses":[{"value":"ada@example.com","verified":true}],"metadata_public":{"role":%q,"apps":["vault"],"other":"preserve"}}`, id, role)
}

func session(role string, at time.Time) string {
	return fmt.Sprintf(`{"id":%q,"active":true,"authenticated_at":%q,"expires_at":%q,"authenticator_assurance_level":"aal1","authentication_methods":[{"method":"password"}],"identity":%s}`, sid, at.Format(time.RFC3339Nano), time.Now().Add(time.Hour).Format(time.RFC3339Nano), identity(actor, role))
}

func (f *fixture) admin() { f.queue(who, 200, session("owner", time.Now().Add(-time.Hour))) }

func TestPublic(t *testing.T) {
	f := setup(t)
	for _, tc := range []struct {
		path        string
		status      int
		body, cache string
	}{
		{"/login", 200, "portal", "no-cache"}, {"/assets/app.js", 200, "script", "immutable"}, {"/assets/missing.js", 404, "", ""}, {"/missing.png", 404, "", ""}, {"/.env", 404, "", ""}, {"/hydra/missing", 404, "", ""}, {"/api/missing", 404, "not_found", "no-store"}, {"/livez", 200, "ok", "no-store"}, {"/api/config", 200, origin, "no-store"},
	} {
		w := f.request("GET", tc.path, "", tc.status)
		expect(t, w.Body.String(), tc.body)
		expect(t, w.Header().Get("Cache-Control"), tc.cache)
	}
	if w := f.request("HEAD", "/login", "", 200); w.Body.Len() != 0 {
		t.Error("HEAD body")
	}
	f.handler = New(f.cfg, slog.New(slog.NewJSONHandler(&f.logs, nil)), fstest.MapFS{})
	f.request("GET", "/login", "", 503)
}

func TestHealthCache(t *testing.T) {
	f := setup(t)
	f.queue("GET /health/ready", 200, "")
	f.queue("GET /health/ready", 503, "")
	a := f.request("GET", "/healthz", "", 503)
	b := f.request("GET", "/healthz", "", 503)
	expect(t, a.Body.String(), "degraded")
	expect(t, b.Body.String(), "unavailable")
	equalJSON(t, a.Body.String(), b.Body.String())
}

func TestMe(t *testing.T) {
	f := setup(t)
	f.admin()
	w := f.request("GET", "/api/me", "", 200)
	for _, v := range []string{`"is_admin":true`, `"name":"Ada Example"`, `"methods":["password"]`, `"email_verified":true`} {
		expect(t, w.Body.String(), v)
	}
	for _, body := range []string{strings.Replace(session("owner", time.Now()), `"active":true`, `"active":false`, 1), strings.Replace(session("owner", time.Now()), `"state":"active"`, `"state":"inactive"`, 1)} {
		f.queue(who, 200, body)
		f.request("GET", "/api/me", "", 401)
	}
}

func TestExpiredSession(t *testing.T) {
	f := setup(t)
	expired := fmt.Sprintf(`{"id":%q,"active":true,"authenticated_at":%q,"expires_at":%q,"identity":{"id":%q,"state":"active","metadata_public":{"role":"owner"}}}`,
		sid, time.Now().Add(-time.Hour).Format(time.RFC3339), time.Now().Add(-time.Minute).Format(time.RFC3339), actor)
	for _, path := range []string{"/api/me", users, clients} {
		f.queue(who, 200, expired)
		f.request("GET", path, "", 401)
	}
}

func TestMeWithoutMetadata(t *testing.T) {
	f := setup(t)
	f.queue(who, 200, fmt.Sprintf(`{"id":%q,"active":true,"authenticated_at":%q,"expires_at":%q,"identity":{"id":%q,"state":"active"}}`,
		sid, time.Now().Format(time.RFC3339), time.Now().Add(time.Hour).Format(time.RFC3339), actor))
	body := f.request("GET", "/api/me", "", 200).Body.String()
	for _, part := range []string{`"metadata_public":{}`, `"traits":{}`, `"apps":[]`, `"role":""`, `"is_admin":false`} {
		expect(t, body, part)
	}
}

func TestLogRedactionAndSecurityHeaders(t *testing.T) {
	f := setup(t)
	inactive := httptest.NewServer(http.NotFoundHandler())
	inactive.Close()
	f.cfg.HydraAdminURL = inactive.URL
	f.cfg.PublicURL = "http://auth.example.com"
	f.handler = New(f.cfg, slog.New(slog.NewJSONHandler(&f.logs, nil)), fstest.MapFS{})
	w := httptest.NewRecorder()
	f.handler.ServeHTTP(w, httptest.NewRequest("GET", "/api"+loginPath, nil))
	if w.Code != 503 || w.Header().Get("Strict-Transport-Security") != "" || strings.Contains(w.Body.String(), "fake-challenge") {
		t.Fatal(w.Code, w.Header(), w.Body)
	}
	for key, want := range map[string]string{
		"Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "Cross-Origin-Opener-Policy": "same-origin",
		"Cross-Origin-Resource-Policy": "same-origin", "Permissions-Policy": "camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)",
		"Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://id.example.com; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
	} {
		if got := w.Header().Get(key); got != want {
			t.Errorf("%s = %s", key, got)
		}
	}
	if id := w.Header().Get("X-Request-ID"); id == "" || !strings.Contains(f.logs.String(), id) {
		t.Error("missing correlated request id")
	}
	expect(t, f.logs.String(), `"path":"/api/hydra/login"`)
	f.checkLogs()
}

func TestMalformedSession(t *testing.T) {
	f := setup(t)
	for _, raw := range []string{"null", "{}", `{"active":true,"identity":{"state":"active"}}`} {
		f.queue(who, 200, raw)
		f.request("GET", "/api/me", "", 502)
	}
}
