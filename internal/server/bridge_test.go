package server

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

const (
	loginPath    = "/hydra/login?login_challenge=fake-challenge"
	completePath = "/api/hydra/login/complete"
	completeBody = `{"login_challenge":"fake-challenge"}`
	consentPath  = "/hydra/consent?consent_challenge=fake-challenge"
)

func loginRequest(query string) string {
	return fmt.Sprintf(`{"request_url":"https://id.example.com/auth?client_id=web&%s","client":{"client_id":"web","client_uri":"javascript:bad"}}`, query)
}

func TestLogin(t *testing.T) {
	for _, tc := range []struct {
		name, query         string
		status              int
		body, location, put string
	}{
		{"SSO", "", 200, session("owner", time.Now().Add(-time.Hour)), "https://id.example.com/continue", acceptLogin},
		{"anonymous", "", 401, "", "/login?login_challenge=fake-challenge", ""},
		{"AAL2", "", 403, pending, "aal=aal2", ""},
		{"none", "prompt=none", 401, "", "https://id.example.com/continue", "PUT /admin/oauth2/auth/requests/login/reject"},
		{"max age fresh", "max_age=60", 200, session("owner", time.Now()), "https://id.example.com/continue", acceptLogin},
		{"max age old", "max_age=60", 200, session("owner", time.Now().Add(-time.Minute)), "refresh=true", ""},
		{"max age invalid", "max_age=x", 200, session("owner", time.Now()), "refresh=true", ""},
		{"opaque", "request_uri=abc", 200, session("owner", time.Now()), "refresh=true", ""},
		{"down", "", 503, "", "/error?code=upstream_unavailable", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := setup(t)
			f.queue(login, 200, loginRequest(tc.query))
			f.queue(who, tc.status, tc.body)
			if tc.put != "" {
				f.queue(tc.put, 200, redirect)
			}
			w := f.request("GET", loginPath, "", 302)
			expect(t, w.Header().Get("Location"), tc.location)
			if tc.put != "" {
				c := f.one(tc.put)
				if c.q.Get("login_challenge") != "fake-challenge" {
					t.Fatal(c.q)
				}
				if tc.put == acceptLogin {
					for _, part := range []string{actor, sid, `"acr":"aal1"`, `"amr":["password"]`, `"remember":true`, `"remember_for":35`} {
						expect(t, c.body, part)
					}
				} else {
					expect(t, c.body, "login_required")
				}
			}
		})
	}
}

func TestCompleteAndMismatch(t *testing.T) {
	f := setup(t)
	for _, status := range []int{401, 200} {
		f.queue(login, 200, loginRequest(""))
		if status == 401 {
			f.queue(who, 401, "")
		} else {
			f.admin()
			f.queue(acceptLogin, 200, redirect)
		}
		f.request("POST", completePath, completeBody, status)
	}
	f.queue(login, 200, `{"skip":true,"session_id":"other","subject":"foreign","request_url":"https://id.example.com/auth"}`)
	f.admin()
	f.queue(revokeLogin, 204, "")
	w := f.request("GET", loginPath, "", 302)
	if f.one(revokeLogin).q.Get("sid") != "other" || w.Header().Get("Location") != "https://id.example.com/auth" {
		t.Fatal(w.Header())
	}
	f.one(acceptLogin)
}

func TestReauthentication(t *testing.T) {
	for _, finish := range []string{"GET", "POST"} {
		t.Run(finish, func(t *testing.T) {
			f := setup(t)
			attempt := func(method, ch string, at time.Time, cookie *http.Cookie, status int) *http.Cookie {
				f.queue(login, 200, loginRequest("prompt=select_account+login"))
				f.queue(who, 200, session("owner", at))
				path, body := strings.Replace(loginPath, "fake-challenge", ch, 1), ""
				if method == "POST" {
					path = completePath
					body = strings.Replace(completeBody, "fake-challenge", ch, 1)
				}
				w := f.request(method, path, body, status, func(r *http.Request) {
					if cookie != nil {
						r.AddCookie(cookie)
					}
				})
				if status == 403 {
					expect(t, w.Body.String(), "reauth_required")
					return nil
				}
				if method == "GET" && w.Header().Get("Location") != "https://id.example.com/continue" {
					expect(t, w.Header().Get("Location"), "refresh=true")
				}
				cookies := w.Result().Cookies()
				if len(cookies) == 0 {
					return nil
				}
				return cookies[0]
			}
			stale := time.Now()
			cookie := attempt("GET", "first", stale, nil, 302)
			if cookie == nil || !cookie.HttpOnly || !cookie.Secure || cookie.SameSite != http.SameSiteLaxMode || cookie.Path != "/" || cookie.MaxAge <= 0 {
				t.Fatal(cookie)
			}
			attempt("GET", "first", stale, cookie, 302)
			attempt("POST", "first", stale, cookie, 403)
			fresh := time.Now()
			attempt("POST", "first", fresh, nil, 403)
			attempt("POST", "second", fresh, cookie, 403)
			second := attempt("GET", "second", stale, nil, 302)
			if second == nil || second.Name == cookie.Name {
				t.Fatal("tabs share a cookie")
			}
			renamed := *cookie
			renamed.Name = second.Name
			attempt("POST", "second", time.Now(), &renamed, 403)
			bad := *cookie
			bad.Value += "X"
			attempt("POST", "first", fresh, &bad, 403)
			f.queue(acceptLogin, 200, redirect)
			status := 200
			if finish == "GET" {
				status = 302
			}
			cleared := attempt(finish, "first", fresh, cookie, status)
			if cleared == nil || cleared.MaxAge >= 0 {
				t.Fatal("missing cookie deletion")
			}
			f.one(acceptLogin)
		})
	}
}

func TestChallenge(t *testing.T) {
	f := setup(t)
	f.request("GET", "/api/hydra/login", "", 400)
	for _, code := range []int{404, 410} {
		f.queue(login, code, "private")
		expect(t, f.request("GET", "/api"+loginPath, "", 410).Body.String(), "challenge_expired")
	}
	f.queue(login, 200, loginRequest(""))
	equalJSON(t, f.request("GET", "/api"+loginPath, "", 200).Body.String(), `{"client":{"id":"web","name":"web","uri":""}}`)
}

func consentRequest(id, sub, scopes string, skip bool) string {
	return fmt.Sprintf(`{"client":{"client_id":%q},"subject":%q,"requested_scope":%s,"requested_access_token_audience":["resource"],"skip":%t}`, id, sub, scopes, skip)
}

func TestConsent(t *testing.T) {
	for _, tc := range []struct {
		id, sub string
		skip    bool
		action  string
	}{
		{"trusted", actor, false, "accept"}, {"trusted-other", actor, false, ""}, {"web", actor, true, "accept"}, {"trusted", target, true, "reject"},
	} {
		t.Run(tc.id+tc.action, func(t *testing.T) {
			f := setup(t)
			f.admin()
			f.queue(consent, 200, consentRequest(tc.id, tc.sub, `["email","openid"]`, tc.skip))
			put := "PUT /admin/oauth2/auth/requests/consent/" + tc.action
			if tc.action != "" {
				f.queue(put, 200, redirect)
			}
			w := f.request("GET", consentPath, "", 302)
			switch tc.action {
			case "":
				expect(t, w.Header().Get("Location"), "/consent?consent_challenge=")
			case "reject":
				expect(t, f.one(put).body, "login_required")
			case "accept":
				equalJSON(t, f.one(put).body, `{"grant_scope":["email","openid"],"grant_access_token_audience":["resource"],"remember":false,"session":{"id_token":{"email":"ada@example.com","email_verified":true,"role":"owner","apps":["vault"]}}}`)
			}
		})
	}
}

func TestConsentDecision(t *testing.T) {
	f := setup(t)
	for _, action := range []string{"accept", "reject"} {
		f.admin()
		f.queue(consent, 200, consentRequest("web", actor, `["profile"]`, false))
		put := "PUT /admin/oauth2/auth/requests/consent/" + action
		f.queue(put, 200, redirect)
		f.request("POST", "/api/hydra/consent", `{"consent_challenge":"fake-challenge","action":"`+action+`","remember":true}`, 200)
		if action == "accept" {
			equalJSON(t, f.one(put).body, `{"grant_scope":["profile"],"grant_access_token_audience":["resource"],"remember":true,"session":{"id_token":{"name":"Ada Example","preferred_username":"","role":"owner","apps":["vault"]}}}`)
		} else {
			expect(t, f.one(put).body, "access_denied")
		}
	}
	f.admin()
	f.queue(consent, 200, consentRequest("web", target, `[]`, false))
	expect(t, f.request("GET", "/api"+consentPath, "", 403).Body.String(), "subject_mismatch")
}

const (
	logoutPath    = "/hydra/logout?logout_challenge=fake-challenge"
	logoutBody    = `{"logout_challenge":"fake-challenge"}`
	acceptLogout  = "PUT /admin/oauth2/auth/requests/logout/accept"
	revokeSession = "DELETE /admin/sessions/" + sid
)

func logoutRequest(sub string, hint bool) string {
	client := "null"
	if hint {
		client = `{"client_id":"web"}`
	}
	return fmt.Sprintf(`{"subject":%q,"rp_initiated":%t,"client":%s}`, sub, hint, client)
}

// Any upstream call that is not queued fails the test, so the cases without
// accept also prove that neither Hydra nor Kratos was told to end anything.
func TestLogout(t *testing.T) {
	const ask = "/logout?logout_challenge=fake-challenge"
	for _, tc := range []struct {
		name, request  string
		status         int
		accept, revoke bool
		location       string
	}{
		{"app the user is signed in to", logoutRequest(actor, true), 200, true, true, "https://id.example.com/continue"},
		{"app, Kratos session already gone", logoutRequest(actor, true), 401, true, false, "https://id.example.com/continue"},
		{"no hint", logoutRequest(actor, false), 200, false, false, ask},
		{"no hint and no session", logoutRequest(actor, false), 401, false, false, ask},
		{"hint of another subject", logoutRequest(target, true), 200, false, false, ask},
		{"unknown subject behind AAL2", logoutRequest(actor, true), 403, false, false, ask},
		{"hint without a client", `{"subject":"` + actor + `","rp_initiated":true}`, 200, false, false, ask},
		{"Kratos down", logoutRequest(actor, true), 503, false, false, "/error?code=upstream_unavailable"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := setup(t)
			f.queue(logout, 200, tc.request)
			if tc.status == 200 {
				f.admin()
			} else {
				f.queue(who, tc.status, pending)
			}
			if tc.accept {
				f.queue(acceptLogout, 200, redirect)
			}
			if tc.revoke {
				f.queue(revokeSession, 503, "")
			}
			if got := f.request("GET", logoutPath, "", 302).Header().Get("Location"); got != tc.location {
				t.Fatal(got)
			}
		})
	}
}

func TestLogoutConfirmation(t *testing.T) {
	f := setup(t)
	f.queue(logout, 200, logoutRequest(actor, false))
	f.admin()
	equalJSON(t, f.request("GET", "/api"+logoutPath, "", 200).Body.String(), `{"identity":{"email":"ada@example.com","username":"","name":"Ada Example"}}`)
	f.queue(logout, 200, logoutRequest(actor, false))
	f.queue(who, 401, "")
	equalJSON(t, f.request("GET", "/api"+logoutPath, "", 200).Body.String(), `{"identity":null}`)

	// Not one upstream call may follow from a cross-site or malformed request.
	for _, foreign := range []string{"null", "https://evil.example.com", ""} {
		f.request("POST", "/api/hydra/logout", logoutBody, 403, func(r *http.Request) {
			r.Header.Set("Origin", foreign)
			if foreign == "" {
				r.Header.Del("Origin")
			}
		})
	}
	f.request("POST", "/api/hydra/logout", logoutBody, 415, func(r *http.Request) { r.Header.Set("Content-Type", "text/plain") })
	f.queue(logout, 200, logoutRequest(actor, false))
	f.queue(who, 503, "")
	f.request("POST", "/api/hydra/logout", logoutBody, 503)

	// The page names the current account, so confirming ends that session.
	for _, sub := range []string{actor, target} {
		f.queue(logout, 200, logoutRequest(sub, false))
		f.admin()
		f.queue(acceptLogout, 200, redirect)
		f.queue(revokeSession, 204, "")
		equalJSON(t, f.request("POST", "/api/hydra/logout", logoutBody, 200).Body.String(), redirect)
	}
}

func TestFreshnessAtCompletion(t *testing.T) {
	f := setup(t)
	f.queue(login, 200, loginRequest("max_age=30"))
	f.queue(who, 200, session("owner", time.Now().Add(-31*time.Second)))
	expect(t, f.request("POST", completePath, completeBody, 403).Body.String(), "reauth_required")
	f.queue(login, 200, loginRequest("max_age=30"))
	f.queue(who, 200, session("owner", time.Now()))
	f.queue(acceptLogin, 200, redirect)
	f.request("POST", completePath, completeBody, 200)
	f.one(acceptLogin)
}

// Hydra drops the parameters of a POST authorization request from request_url,
// so a prompt=login in its body must not turn into silent single sign-on.
func TestPostedAuthorizationNeedsFreshLogin(t *testing.T) {
	f := setup(t)
	f.queue(login, 200, `{"request_url":"https://id.example.com/auth","client":{"client_id":"web"}}`)
	f.queue(who, 200, session("owner", time.Now()))
	expect(t, f.request("GET", loginPath, "", 302).Header().Get("Location"), "refresh=true")
}

func TestDisplayName(t *testing.T) {
	for in, want := range map[string]string{
		"Vault  \u202eevil\u2066\n": "Vault evil", "\u200b\u202e": "", "Çağrı Notları": "Çağrı Notları",
		strings.Repeat("ş", 81): strings.Repeat("ş", 79) + "…",
	} {
		if got := displayName(in); got != want {
			t.Errorf("%q: got %q", in, got)
		}
	}
	f := setup(t)
	f.queue(login, 200, `{"request_url":"https://id.example.com/auth?client_id=web","client":{"client_id":"web","client_name":"\u202e\u200b"}}`)
	expect(t, f.request("GET", "/api"+loginPath, "", 200).Body.String(), `"name":"web"`)
}

func TestDuplicateChallenge(t *testing.T) {
	f := setup(t)
	expect(t, f.request("GET", loginPath+"&login_challenge=other", "", 302).Header().Get("Location"), "/error?code=invalid_challenge")
	f.request("GET", "/api"+consentPath+"&consent_challenge=other", "", 400)
}

// max_age=0 can never be satisfied by comparing ages; one login made after the
// challenge was first seen must be enough, and an older one must not.
func TestMaxAgeZero(t *testing.T) {
	f := setup(t)
	ask := func(method, path, body string, at time.Time, cookie *http.Cookie, status int) *http.Response {
		f.queue(login, 200, loginRequest("max_age=0"))
		f.queue(who, 200, session("owner", at))
		return f.request(method, path, body, status, func(r *http.Request) {
			if cookie != nil {
				r.AddCookie(cookie)
			}
		}).Result()
	}
	stale := time.Now()
	res := ask("GET", loginPath, "", stale, nil, 302)
	expect(t, res.Header.Get("Location"), "refresh=true")
	if len(res.Cookies()) != 1 {
		t.Fatal(res.Cookies())
	}
	cookie := res.Cookies()[0]
	ask("POST", completePath, completeBody, stale, cookie, 403)
	ask("POST", completePath, completeBody, time.Now(), nil, 403)
	f.queue(acceptLogin, 200, redirect)
	ask("POST", completePath, completeBody, time.Now(), cookie, 200)
	f.one(acceptLogin)
}

func TestVerifiedEmailIgnoresCase(t *testing.T) {
	f := setup(t)
	f.queue(who, 200, strings.Replace(session("owner", time.Now()), `"email":"ada@example.com"`, `"email":"Ada@Example.com"`, 1))
	expect(t, f.request("GET", "/api/me", "", 200).Body.String(), `"email_verified":true`)
}

func TestConsentNoMatchingEmail(t *testing.T) {
	f := setup(t)
	body := strings.Replace(session("", time.Now()), `"value":"ada@example.com"`, `"value":"other@example.com"`, 1)
	f.queue(who, 200, strings.Replace(body, `"apps":["vault"]`, `"apps":null`, 1))
	f.queue(consent, 200, consentRequest("trusted", actor, `["email"]`, false))
	f.queue(acceptConsent, 200, redirect)
	f.request("GET", consentPath, "", 302)
	equalJSON(t, f.one(acceptConsent).body, `{"grant_scope":["email"],"grant_access_token_audience":["resource"],"remember":false,"session":{"id_token":{"email":"ada@example.com","email_verified":false,"apps":[]}}}`)
}

func TestConsentRequiresSession(t *testing.T) {
	f := setup(t)
	f.queue(consent, 200, consentRequest("trusted", target, "[]", true))
	f.admin()
	expect(t, f.request("POST", "/api/hydra/consent", `{"action":"accept","consent_challenge":"fake-challenge"}`, 403).Body.String(), "subject_mismatch")
	f.queue(consent, 200, consentRequest("trusted", actor, "[]", true))
	f.queue(who, 401, "")
	f.queue("PUT /admin/oauth2/auth/requests/consent/reject", 200, redirect)
	f.request("GET", consentPath, "", 302)
}

func TestUnusableHydraResponses(t *testing.T) {
	f := setup(t)
	f.admin()
	f.queue(login, 200, loginRequest(""))
	f.queue(acceptLogin, 200, `{"redirect_to":"javascript:bad"}`)
	expect(t, f.request("GET", loginPath, "", 302).Header().Get("Location"), "/error?code=upstream_unavailable")
	f.queue(login, 200, `{}`)
	f.request("GET", "/api"+loginPath, "", 502)
}

func TestRememberedLoginNeedsSession(t *testing.T) {
	f := setup(t)
	f.queue(login, 200, `{"skip":true,"subject":"`+actor+`","request_url":"https://id.example.com/login"}`)
	f.queue(who, 401, "")
	expect(t, f.request("GET", loginPath, "", 302).Header().Get("Location"), "/login?login_challenge=")
}

func TestBridgeOrigins(t *testing.T) {
	f := setup(t)
	for _, path := range []string{completePath, "/api/hydra/consent"} {
		f.request("POST", path, completeBody, 403, func(r *http.Request) { r.Header.Set("Origin", "null") })
		f.request("POST", path, `{"extra":true}`, 400)
	}
}
