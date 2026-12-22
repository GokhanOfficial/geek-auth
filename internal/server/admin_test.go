package server

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

const (
	users        = "/api/admin/users"
	clients      = "/api/admin/clients"
	identities   = "/admin/identities"
	oidc         = "/admin/clients"
	passwordBody = `{"email":"ada@example.com","role":"admin","apps":[],"password":"fake-password"}`
	recoveryBody = `{"email":"ada@example.com","role":"user","apps":[],"send_recovery_link":true}`
	clientBody   = `{"client_name":"Example","redirect_uris":["https://example.com/cb"],"grant_types":["authorization_code"],"scope":"openid","token_endpoint_auth_method":"client_secret_basic"}`
	clientJSON   = `{"client_id":"web","client_name":"Example","client_secret":"fake-secret","registration_access_token":"fake-token","redirect_uris":["https://example.com/cb"],"grant_types":["authorization_code"],"token_endpoint_auth_method":"client_secret_basic"}`
)

func TestAdminChecks(t *testing.T) {
	for _, tc := range []struct {
		name                                  string
		status                                int
		session, origin, referer, media, body string
		want                                  int
		code                                  string
	}{
		{"unsigned", 401, "", "", "", "", "", 401, "unauthenticated"},
		{"aal", 403, pending, "", "", "", "", 403, "aal2_required"},
		{"role", 200, session("admin", time.Now()), "", "", "", "", 403, "forbidden"},
		{"missing", 200, "", "", "", "", "", 403, "origin_mismatch"},
		{"null", 200, "", "null", origin, "", "", 403, "origin_mismatch"},
		{"wrong", 200, "", origin + ".example.com", origin, "", "", 403, "origin_mismatch"},
		{"port", 200, "", origin + ":1234", "", "", "", 403, "origin_mismatch"},
		{"media", 200, "", origin, "", "text/plain", "{}", 415, "unsupported_media_type"},
		{"unknown", 200, "", origin, "", "application/json", `{"is_admin":true}`, 400, "invalid_request"},
		{"trailing", 200, "", origin, "", "application/json", "{}{}", 400, "invalid_request"},
		{"duplicate", 200, "", origin, "", "application/json", `{"role":"admin","role":"user"}`, 400, "invalid_request"},
		{"large", 200, "", origin, "", "application/json", strings.Repeat("x", 65537), 413, "payload_too_large"},
		{"referer", 200, "", "", origin + "/admin/users", "application/json", passwordBody, 201, "user"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := setup(t)
			if tc.status == 200 && tc.session == "" {
				f.admin()
			} else {
				f.queue(who, tc.status, tc.session)
			}
			if tc.want == 201 {
				f.queue("POST "+identities, 201, identity(target, "owner"))
			}
			w := f.request("POST", users, tc.body, tc.want, func(r *http.Request) {
				r.Header.Del("Origin")
				if tc.origin != "" {
					r.Header.Set("Origin", tc.origin)
				}
				if tc.referer != "" {
					r.Header.Set("Referer", tc.referer)
				}
				r.Header.Set("Content-Type", tc.media)
			})
			expect(t, w.Body.String(), tc.code)
			expect(t, f.logs.String(), `"action"`)
			expect(t, f.logs.String(), `"outcome"`)
		})
	}
}

func TestLockout(t *testing.T) {
	f := setup(t)
	for _, body := range []string{`{"role":"user"}`, `{"state":"inactive"}`, ""} {
		f.admin()
		method := "PATCH"
		if body == "" {
			method = "DELETE"
		}
		w := f.request(method, users+"/"+strings.ToUpper(actor), body, 409)
		expect(t, w.Body.String(), "self_lockout")
	}
}

func TestUnavailable(t *testing.T) {
	f := setup(t)
	for _, route := range []string{
		"GET /api/me", "GET " + users, "POST " + users, "GET " + users + "/" + target, "PATCH " + users + "/" + target, "DELETE " + users + "/" + target,
		"POST " + users + "/" + target + "/recovery", "DELETE " + users + "/" + target + "/sessions", "GET " + clients, "POST " + clients,
		"GET " + clients + "/web", "PATCH " + clients + "/web", "DELETE " + clients + "/web",
		"POST " + completePath, "GET /api" + consentPath, "POST /api/hydra/consent", "GET " + consentPath,
	} {
		method, path, _ := strings.Cut(route, " ")
		body := ""
		if path == completePath {
			body = completeBody
			f.queue(login, 200, loginRequest(""))
		}
		if strings.Contains(path, "/hydra/consent") {
			f.queue(consent, 200, consentRequest("trusted", actor, "[]", true))
			if method == "POST" {
				body = `{"consent_challenge":"fake","action":"accept"}`
			}
		}
		f.queue(who, 503, "fake-secret")
		status := 503
		if path == consentPath {
			status = 302
		}
		f.request(method, path, body, status)
	}
}

func TestUsers(t *testing.T) {
	f := setup(t)
	f.admin()
	f.queue("POST "+identities, 201, identity(target, "owner"))
	w := f.request("POST", users, passwordBody, 201)
	expect(t, w.Body.String(), `"role":"owner"`)
	expect(t, w.Body.String(), `"recovery":null`)
	create := f.one("POST " + identities)
	expect(t, create.body, `"role":"owner"`)
	expect(t, create.body, `"password":"fake-password"`)
	for _, v := range []string{actor, target, `"outcome":"success"`} {
		expect(t, f.logs.String(), v)
	}
	f.admin()
	f.queue("GET "+identities+"/"+target, 200, identity(target, "user"))
	expect(t, f.request("GET", users+"/"+target, "", 200).Body.String(), `"is_self":false`)
	f.admin()
	f.queue("GET "+identities, 200, "["+identity(actor, "owner")+"]", `<https://id.example.com/page?page_token=next%2B1>; rel="next"`)
	list := f.request("GET", users+"?page_token=input&page_size=11", "", 200)
	expect(t, list.Body.String(), `"is_self":true`)
	expect(t, list.Body.String(), `"next_page_token":"next+1"`)
	q := f.one("GET " + identities).q
	if q.Get("page_size") != "11" || q.Get("page_token") != "input" {
		t.Fatal(q)
	}
	f.admin()
	f.queue("DELETE "+identities+"/"+target, 204, "")
	f.queue(revokeLogin, 204, "")
	f.queue(revokeConsent, 503, "")
	expect(t, f.request("DELETE", users+"/"+target, "", 200).Body.String(), "hydra_revoke_failed")
	if f.one(revokeLogin).q.Get("subject") != target || f.one(revokeConsent).q.Get("all") != "true" || f.one(revokeConsent).q.Get("subject") != target {
		t.Fatal("wrong revocation")
	}
}

func TestFilter(t *testing.T) {
	f := setup(t)
	f.admin()
	f.queue("GET "+identities, 200, "["+identity(actor, "owner")+"]", `<https://example.com/?page_token=abc>; rel="next"`)
	f.queue("GET "+identities, 200, "["+identity(target, "user")+"]")
	w := f.request("GET", users+"?q=ADA&role=user&state=active", "", 200)
	expect(t, w.Body.String(), target)
	if strings.Contains(w.Body.String(), actor) || f.calls[1].q.Get("page_size") != "250" || f.calls[2].q.Get("page_token") != "abc" {
		t.Fatal(w.Body, f.calls)
	}
}

func TestPatch(t *testing.T) {
	for _, metadata := range []string{`{"other":"preserve","role":"user"}`, "null", ""} {
		t.Run(metadata, func(t *testing.T) {
			f := setup(t)
			f.admin()
			before := `{"id":"` + target + `","state":"active","traits":{"email":"old@example.com","other":true}`
			if metadata != "" {
				before += `,"metadata_public":` + metadata
			}
			f.queue("GET "+identities+"/"+target, 200, before+"}")
			patch := "PATCH " + identities + "/" + target
			f.queue(patch, 200, identity(target, "owner"))
			kratos := "DELETE " + identities + "/" + target + "/sessions"
			f.queue(kratos, 500, "")
			f.queue(revokeLogin, 500, "")
			f.queue(revokeConsent, 204, "")
			w := f.request("PATCH", users+"/"+target, `{"state":"inactive","role":"admin","apps":[],"username":"ada","email":"new@example.com"}`, 200)
			expect(t, w.Body.String(), "kratos_revoke_failed")
			expect(t, w.Body.String(), "hydra_revoke_failed")
			b := f.one(patch).body
			for _, str := range []string{`"path":"/metadata_public/role"`, `"value":"owner"`, `"path":"/metadata_public/apps"`, `"op":"add","path":"/traits/username"`, `"op":"replace","path":"/traits/email"`} {
				expect(t, b, str)
			}
			if strings.Contains(b, `"path":"/metadata_public"`) != (metadata == "" || metadata == "null") || strings.Contains(b, "other") {
				t.Fatal(b)
			}
			if f.calls[2].route != patch || f.calls[3].route != kratos {
				t.Fatal(f.calls)
			}
		})
	}
}

func TestEmptyTraitIsRemoved(t *testing.T) {
	f := setup(t)
	patch := "PATCH " + identities + "/" + target
	f.admin()
	f.queue("GET "+identities+"/"+target, 200, `{"id":"`+target+`","state":"active","traits":{"email":"old@example.com","username":"old"}}`)
	f.queue(patch, 200, identity(target, "user"))
	f.request("PATCH", users+"/"+target, `{"username":"","name":""}`, 200)
	equalJSON(t, f.one(patch).body, `[{"op":"remove","path":"/traits/username"}]`)
	// Nothing to change: no write at all.
	f.admin()
	f.queue("GET "+identities+"/"+target, 200, `{"id":"`+target+`","state":"active","traits":{"email":"old@example.com"}}`)
	f.request("PATCH", users+"/"+target, `{"username":""}`, 200)
}

func TestRecovery(t *testing.T) {
	f := setup(t)
	f.admin()
	f.queue("POST "+identities, 201, identity(target, "user"))
	f.queue("POST /admin/recovery/link", 500, "")
	w := f.request("POST", users, recoveryBody, 201)
	expect(t, w.Body.String(), "recovery_failed")
	expect(t, w.Body.String(), `"recovery":null`)
	f.admin()
	f.queue("POST /admin/recovery/link", 404, "")
	f.queue("POST /admin/recovery/code", 200, `{"recovery_link":"https://auth.example.com/recovery?flow=fake-flow","recovery_code":"fake-code","expires_at":"2030-01-01T00:00:00Z"}`)
	expect(t, f.request("POST", users+"/"+target+"/recovery", "", 200).Body.String(), "fake-code")
	f.checkLogs()
}

func (f *fixture) checkLogs() {
	f.t.Helper()
	for _, s := range []string{"fake-token", "fake-secret", "fake-password", "fake-code", "fake-cookie", "fake-flow", "/recovery?", "fake-challenge", "ada@example.com", "private-auth"} {
		if strings.Contains(f.logs.String(), s) {
			f.t.Fatal("log leak", s)
		}
	}
}

func TestClients(t *testing.T) {
	f := setup(t)
	f.admin()
	f.queue("POST "+oidc, 201, clientJSON)
	w := f.request("POST", clients, clientBody, 201)
	expect(t, w.Body.String(), `"client_secret":"fake-secret"`)
	if strings.Count(w.Body.String(), "fake-secret") != 1 || strings.Contains(w.Body.String(), "fake-token") {
		t.Fatal(w.Body)
	}
	expect(t, f.one("POST "+oidc).body, `"response_types":["code"]`)
	f.admin()
	f.queue("GET "+oidc, 200, "["+clientJSON+"]", `<https://example.com/?page_token=abc>; rel="next"`)
	list := f.request("GET", clients, "", 200)
	expect(t, list.Body.String(), `"next_page_token":"abc"`)
	f.admin()
	f.queue("GET "+oidc+"/web", 200, clientJSON)
	get := f.request("GET", clients+"/web", "", 200)
	f.admin()
	f.queue("GET "+oidc+"/web", 200, clientJSON)
	f.queue("PATCH "+oidc+"/web", 200, clientJSON)
	patch := f.request("PATCH", clients+"/web", `{"client_name":"Updated"}`, 200)
	for _, resp := range []string{get.Body.String(), list.Body.String(), patch.Body.String()} {
		expect(t, resp, `"client_id":"web"`)
		if strings.Contains(resp, "fake-secret") || strings.Contains(resp, "fake-token") || strings.Contains(resp, `"client_secret":`) {
			t.Fatal(resp)
		}
	}
	equalJSON(t, f.one("PATCH "+oidc+"/web").body, `[{"op":"add","path":"/client_name","value":"Updated"}]`)
	f.admin()
	f.queue("DELETE "+oidc+"/web", 204, "")
	f.request("DELETE", clients+"/web", "", 204)
	f.queue(login, 503, "fake-secret")
	f.request("GET", "/api"+loginPath, "", 503)
	f.checkLogs()
}

func TestInvalidInput(t *testing.T) {
	f := setup(t)
	for _, uri := range []string{"http://example.com", "https://example.com/#", "https://user@example.com", "https://*.example.com", "//example.com", "javascript:bad", "http://localhost.example.com", "http://127.0.0.2/"} {
		f.admin()
		f.request("POST", clients, strings.Replace(clientBody, "https://example.com/cb", uri, 1), 400)
	}
	for _, body := range []string{strings.Replace(clientBody, "authorization_code", "implicit", 1), strings.Replace(clientBody, `["https://example.com/cb"]`, "[]", 1), strings.NewReplacer("authorization_code", "client_credentials", "client_secret_basic", "none").Replace(clientBody)} {
		f.admin()
		f.request("POST", clients, body, 400)
	}
	for _, id := range []string{".", "..", "%2e%2e", "a%2fb", "a%5Cb", strings.Repeat("x", 300)} {
		f.admin()
		f.request("DELETE", clients+"/"+id, "", 400)
	}
	for _, path := range []string{users, clients} {
		f.admin()
		f.request("GET", path+"?page_token="+strings.Repeat("x", 1025), "", 400)
	}
	for _, id := range []string{"bad", "%2e%2e"} {
		f.admin()
		f.request("DELETE", users+"/"+id, "", 400)
	}
	for _, send := range []bool{false, true} {
		f.admin()
		password := ""
		if send {
			password = `,"password":"fake-password"`
		}
		f.request("POST", users, fmt.Sprintf(`{"email":"ada@example.com","send_recovery_link":%t%s}`, send, password), 400)
	}
}

func TestAlreadyRevoked(t *testing.T) {
	f := setup(t)
	f.admin()
	f.queue("DELETE "+identities+"/"+target+"/sessions", 404, "")
	f.queue(revokeLogin, 204, "")
	f.queue(revokeConsent, 204, "")
	equalJSON(t, f.request("DELETE", users+"/"+target+"/sessions", "", 200).Body.String(), `{"warnings":[]}`)
}

func TestFailedWriteDoesNotRevoke(t *testing.T) {
	f := setup(t)
	for _, status := range []int{400, 409} {
		f.admin()
		f.queue("POST "+identities, status, "fake-password")
		w := f.request("POST", users, passwordBody, status)
		if strings.Contains(w.Body.String(), "fake-password") {
			t.Fatal(w.Body)
		}
	}
	f.admin()
	f.queue("GET "+identities+"/"+target, 200, identity(target, "user"))
	f.queue("PATCH "+identities+"/"+target, 409, "")
	f.request("PATCH", users+"/"+target, `{"role":"admin"}`, 409)
	f.admin()
	f.queue("DELETE "+identities+"/"+target, 500, "")
	f.request("DELETE", users+"/"+target, "", 502)
	f.checkLogs()
}

func TestFilterCap(t *testing.T) {
	f := setup(t)
	f.admin()
	page := "[" + strings.Repeat(identity(actor, "owner")+",", 249) + identity(actor, "owner") + "]"
	for i := 1; i <= 20; i++ {
		f.queue("GET "+identities, 200, page, fmt.Sprintf(`</admin/identities?page_token=%d>; rel="next"`, i))
	}
	equalJSON(t, f.request("GET", users+"?role=user", "", 200).Body.String(), `{"truncated":true,"users":[],"next_page_token":""}`)
	f.admin()
	f.queue("GET "+identities, 200, page)
	w := f.request("GET", users+"?state=active", "", 200)
	if strings.Count(w.Body.String(), actor) != 200 {
		t.Error("wrong result count")
	}
	expect(t, w.Body.String(), `"truncated":true`)
}

func TestClientCompatibility(t *testing.T) {
	f := setup(t)
	for _, uri := range []string{"http://127.0.0.1:8000", "http://[::1]/cb", "http://localhost/cb", "com.example.app:/redirect"} {
		f.admin()
		f.queue("POST "+oidc, 201, strings.Replace(clientJSON, "client_secret_basic", "none", 1))
		w := f.request("POST", clients, strings.NewReplacer("https://example.com/cb", uri, "client_secret_basic", "none").Replace(clientBody), 201)
		expect(t, w.Body.String(), `"client_secret":""`)
	}
	f.admin()
	f.queue("GET "+oidc+"/web", 200, clientJSON)
	f.request("PATCH", clients+"/web", `{"redirect_uris":[]}`, 400)
	f.admin()
	f.request("PATCH", clients+"/web", `{"client_id":"changed"}`, 400)
}

func TestForeignClientStaysEditable(t *testing.T) {
	f := setup(t)
	foreign := strings.NewReplacer("https://example.com/cb", "http://app.example.com/cb", "client_secret_basic", "private_key_jwt").Replace(clientJSON)
	f.admin()
	f.queue("GET "+oidc+"/web", 200, foreign)
	f.queue("PATCH "+oidc+"/web", 200, foreign)
	f.request("PATCH", clients+"/web", `{"client_name":"Updated"}`, 200)
	equalJSON(t, f.one("PATCH "+oidc+"/web").body, `[{"op":"add","path":"/client_name","value":"Updated"}]`)
	for _, body := range []string{`{"redirect_uris":["http://app.example.com/cb"]}`, `{"token_endpoint_auth_method":"private_key_jwt"}`, `{"grant_types":["implicit"]}`} {
		f.admin()
		f.queue("GET "+oidc+"/web", 200, foreign)
		f.request("PATCH", clients+"/web", body, 400)
	}
	f.admin()
	f.queue("GET "+oidc+"/web", 200, strings.Replace(foreign, "private_key_jwt", "none", 1))
	f.request("PATCH", clients+"/web", `{"grant_types":["client_credentials"]}`, 400)
}

func TestClientPath(t *testing.T) {
	f := setup(t)
	f.admin()
	f.queue("GET "+oidc+"/a?b#c", 200, clientJSON)
	f.request("GET", clients+"/a%3Fb%23c", "", 200)
	if len(f.one("GET "+oidc+"/a?b#c").q) != 0 {
		t.Fatal("client id changed query")
	}
}
