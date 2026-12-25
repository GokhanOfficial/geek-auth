#!/usr/bin/env python3
"""End-to-end check of the running local example stack (standard library only).

Drives the portal, Kratos and Hydra like a browser would: admin API, OIDC login,
consent, SSO, forced re-authentication, logout and its confirmation, revocation.
Waits for the stack, creates its own users and client and removes them again.

    docker compose -f docker-compose.example.yml up --build -d
    python3 -I scripts/e2e.py
"""
import base64
import http.cookiejar
import json
import pathlib
import secrets
import subprocess
import time
import urllib.error
import urllib.parse as up
import urllib.request as ur

PORTAL, KRATOS, HYDRA = "http://localhost:8080", "http://localhost:4433", "http://localhost:4444"
CALLBACK = "http://localhost:9999/callback"
COMPOSE = ["docker", "compose", "-f", str(pathlib.Path(__file__).parents[1] / "docker-compose.example.yml")]
RUN = secrets.token_hex(3)


class NoRedirect(ur.HTTPRedirectHandler):
    def redirect_request(self, *_):
        return None


class Browser:
    def __init__(self):
        self.opener = ur.build_opener(ur.HTTPCookieProcessor(http.cookiejar.CookieJar()), NoRedirect)

    def call(self, method, url, body=None, **headers):
        headers = {"Accept": "application/json", **{k.replace("_", "-"): v for k, v in headers.items()}}
        data = None
        if isinstance(body, bytes):
            data = body
        elif body is not None:
            data, headers["Content-Type"] = json.dumps(body).encode(), "application/json"
        try:
            res = self.opener.open(ur.Request(url, data, headers, method=method), timeout=15)
        except urllib.error.HTTPError as err:
            res = err
        text = res.read().decode()
        try:
            parsed = json.loads(text)
        except ValueError:
            parsed = text
        return res.status, parsed, res.headers.get("Location", "")

    def api(self, method, path, body=None, origin=PORTAL):
        status, data, _ = self.call(method, PORTAL + path, body, **({"Origin": origin} if origin else {}))
        return status, data

    def follow(self, url):
        """Follow redirects until a portal page or the client callback is reached."""
        for _ in range(12):
            _, _, location = self.call("GET", url)
            if not location:
                return url
            url = up.urljoin(url, location)
            path = up.urlparse(url).path
            if url.startswith(CALLBACK) or (url.startswith(PORTAL) and not path.startswith("/hydra/")):
                return url
        raise AssertionError("redirect loop")

    def login(self, identifier, password, query=""):
        status, flow, _ = self.call("GET", f"{KRATOS}/self-service/login/browser{query}", Origin=PORTAL)
        assert status == 200, (status, flow)
        csrf = next(n["attributes"]["value"] for n in flow["ui"]["nodes"] if n["attributes"].get("name") == "csrf_token")
        body = {"method": "password", "identifier": identifier, "password": password, "csrf_token": csrf}
        return self.call("POST", flow["ui"]["action"], body, Origin=PORTAL)[0]


def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name, "" if ok else detail)
    if not ok:
        raise SystemExit(1)


def query(url, key):
    return up.parse_qs(up.urlparse(url).query).get(key, [""])[0]


def kratos_admin(path, body):
    out = subprocess.run([*COMPOSE, "exec", "-T", "kratos", "wget", "-qO-", "--header", "Content-Type: application/json",
                          "--post-data", json.dumps(body), "http://127.0.0.1:4434" + path],
                         check=True, capture_output=True, stdin=subprocess.DEVNULL).stdout
    return json.loads(out)


def authorize_url(client_id, **extra):
    return f"{HYDRA}/oauth2/auth?" + up.urlencode({
        "client_id": client_id, "response_type": "code", "scope": "openid email profile offline_access",
        "redirect_uri": CALLBACK, "state": secrets.token_hex(8), **extra})


def token(client_id, secret, **form):
    req = ur.Request(f"{HYDRA}/oauth2/token", up.urlencode(form).encode(),
                     {"Authorization": "Basic " + base64.b64encode(f"{client_id}:{secret}".encode()).decode()})
    try:
        return 200, json.load(ur.urlopen(req, timeout=15))
    except urllib.error.HTTPError as err:
        return err.code, {}


def claims(id_token):
    part = id_token.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))


def wait_until_healthy(seconds=90):
    """The containers start in any order; /healthz answers 200 once all three are ready."""
    deadline = time.monotonic() + seconds
    while True:
        try:
            status, health, _ = Browser().call("GET", PORTAL + "/healthz")
        except OSError as err:
            status, health = 0, err
        if status == 200 or time.monotonic() > deadline:
            return status == 200, health
        time.sleep(0.5)


def main():
    check("portal, Kratos and Hydra are healthy", *wait_until_healthy())

    admin_pw, user_pw = secrets.token_urlsafe(18), secrets.token_urlsafe(18)
    admin_name, user_name = f"e2e-admin-{RUN}", f"e2e-user-{RUN}"
    kratos_admin("/admin/identities", {
        "schema_id": "default", "state": "active", "metadata_public": {"role": "admin"},
        "traits": {"email": f"{admin_name}@example.com", "username": admin_name},
        "credentials": {"password": {"config": {"password": admin_pw}}}})
    admin = Browser()
    check("anonymous admin call is 401", admin.api("GET", "/api/admin/users")[0] == 401)
    check("administrator signs in by username", admin.login(admin_name, admin_pw) == 200)
    _, me = admin.api("GET", "/api/me")
    check("session belongs to an administrator", me.get("is_admin") is True, me)
    admin_id = me["identity"]["id"]
    user_id = client_id = ""

    try:
        new_user = {"email": f"{user_name}@example.com", "username": user_name, "name": "Örnek Kişi",
                    "password": user_pw, "role": "user", "apps": ["vault"], "send_recovery_link": False}
        for label, origin in (("missing", None), ("foreign", "https://evil.example.com"), ("null", "null")):
            status, _ = admin.api("POST", "/api/admin/users", new_user, origin)
            check(f"{label} Origin is rejected", status == 403, status)
        status, created = admin.api("POST", "/api/admin/users", new_user)
        check("user created", status == 201, created)
        user_id = created["user"]["id"]
        _, found = admin.api("GET", f"/api/admin/users?q={user_name}")
        _, cleared = admin.api("PATCH", f"/api/admin/users/{user_id}", {"username": ""})
        check("username can be removed", cleared.get("user", {}).get("username") == "", cleared)
        status, _ = admin.api("PATCH", f"/api/admin/users/{user_id}", {"username": user_name})
        check("username can be set again", status == 200, status)
        check("user found by search", [u["id"] for u in found["users"]] == [user_id], found)

        status, created = admin.api("POST", "/api/admin/clients", {
            "client_name": f"E2E {RUN}", "redirect_uris": [CALLBACK],
            "post_logout_redirect_uris": [CALLBACK], "grant_types": ["authorization_code", "refresh_token"],
            "scope": "openid email profile offline_access", "token_endpoint_auth_method": "client_secret_basic"})
        check("OIDC client created with a secret", status == 201 and created["client_secret"], status)
        client_id, secret = created["client"]["client_id"], created["client_secret"]
        _, shown = admin.api("GET", f"/api/admin/clients/{client_id}")
        check("secret is not shown again", secret not in json.dumps(shown))
        status, shown = admin.api("PATCH", f"/api/admin/clients/{client_id}", {"client_name": f"E2E renamed {RUN}"})
        check("client edited", status == 200 and shown["client"]["client_name"].startswith("E2E renamed"), shown)

        for label, body in (("demote", {"role": "user"}), ("freeze", {"state": "inactive"})):
            status, _ = admin.api("PATCH", f"/api/admin/users/{admin_id}", body)
            check(f"administrator cannot {label} themselves", status == 409, status)
        check("administrator cannot delete themselves", admin.api("DELETE", f"/api/admin/users/{admin_id}")[0] == 409)

        # --- OIDC login without a session
        user = Browser()
        page = user.follow(authorize_url(client_id))
        challenge = query(page, "login_challenge")
        check("no session: login page with the challenge", up.urlparse(page).path == "/login" and challenge, page[:80])
        done = {"login_challenge": challenge}
        check("completion without a session is 401", user.api("POST", "/api/hydra/login/complete", done)[0] == 401)
        check("wrong password is rejected", user.login(user_name, "wrong-" + user_pw) == 400)
        check("user signs in", user.login(user_name, user_pw) == 200)
        check("normal user gets 403 from the admin API", user.api("GET", "/api/admin/users")[0] == 403)
        status, res = user.api("POST", "/api/hydra/login/complete", done)
        check("completion with a session is accepted", status == 200, res)
        page = user.follow(res["redirect_to"])
        consent = query(page, "consent_challenge")
        check("untrusted client: consent page", up.urlparse(page).path == "/consent" and consent, page[:80])
        check("foreign session cannot answer the consent",
              admin.api("POST", "/api/hydra/consent", {"consent_challenge": consent, "action": "accept", "remember": False})[0] == 403)
        status, res = user.api("POST", "/api/hydra/consent", {"consent_challenge": consent, "action": "accept", "remember": True})
        check("consent accepted", status == 200, res)
        code = query(user.follow(res["redirect_to"]), "code")
        status, tokens = token(client_id, secret, grant_type="authorization_code", code=code, redirect_uri=CALLBACK)
        check("code exchanged", status == 200, status)
        got = claims(tokens["id_token"])
        want = {"sub": user_id, "email": f"{user_name}@example.com", "email_verified": False,
                "preferred_username": user_name, "name": "Örnek Kişi", "role": "user", "apps": ["vault"]}
        check("ID token claims", all(got.get(k) == v for k, v in want.items()), got)
        bearer = {"Authorization": "Bearer " + tokens["access_token"]}
        info = Browser().call("GET", HYDRA + "/userinfo", **bearer)[1]
        check("UserInfo claims", all(info.get(k) == v for k, v in want.items()), info)

        # --- single sign-on and forced re-authentication
        page = user.follow(authorize_url(client_id))
        check("second login needs no screen", page.startswith(CALLBACK) and query(page, "code"), page[:80])
        time.sleep(1)
        target, _, form = authorize_url(client_id, prompt="login").partition("?")
        _, _, location = user.call("POST", target, form.encode(), Content_Type="application/x-www-form-urlencoded")
        page = user.follow(location)
        check("prompt=login sent by POST is honoured too", query(page, "refresh") == "true", page[:80])
        page = user.follow(authorize_url(client_id, prompt="login"))
        challenge = query(page, "login_challenge")
        check("prompt=login shows the login page", query(page, "refresh") == "true" and challenge, page[:80])
        status, res = user.api("POST", "/api/hydra/login/complete", {"login_challenge": challenge})
        check("old session does not satisfy prompt=login", status == 403 and res["error"]["code"] == "reauth_required", res)
        check("user re-authenticates", user.login(user_name, user_pw, "?refresh=true") == 200)
        status, res = user.api("POST", "/api/hydra/login/complete", {"login_challenge": challenge})
        check("fresh login satisfies prompt=login", status == 200, res)
        user.follow(res["redirect_to"])

        # --- a logout that no app of this user vouches for must be confirmed
        logout = f"{HYDRA}/oauth2/sessions/logout"
        hint = "?" + up.urlencode({"id_token_hint": tokens["id_token"], "post_logout_redirect_uri": CALLBACK, "state": "bye"})
        page = admin.follow(logout + hint)
        check("ID token of another user: confirmation page",
              up.urlparse(page).path == "/logout" and query(page, "logout_challenge"), page[:80])
        check("the other account stays signed in", admin.api("GET", "/api/me")[0] == 200)
        page = user.follow(logout)
        challenge = query(page, "logout_challenge")
        check("logout without an ID token: confirmation page", up.urlparse(page).path == "/logout" and challenge, page[:80])
        _, shown, _ = user.call("GET", f"{PORTAL}/api/hydra/logout?" + up.urlencode({"logout_challenge": challenge}))
        check("the page names the account", (shown.get("identity") or {}).get("username") == user_name, shown)
        done = {"logout_challenge": challenge}
        for label, origin in (("missing", None), ("foreign", "https://evil.example.com"), ("null", "null")):
            status, _ = user.api("POST", "/api/hydra/logout", done, origin)
            check(f"logout with {label} Origin is rejected", status == 403, status)
        check("nobody was signed out so far", user.api("GET", "/api/me")[0] == 200)
        page = user.follow(authorize_url(client_id))
        check("single sign-on still works", page.startswith(CALLBACK) and query(page, "code"), page[:80])
        status, res = user.api("POST", "/api/hydra/logout", done)
        check("confirmed logout is accepted", status == 200, res)
        page = user.follow(res["redirect_to"])
        check("confirmed logout ends at the login page", up.urlparse(page).path == "/login", page[:80])
        check("confirmed logout ends the Kratos session", user.api("GET", "/api/me")[0] == 401)
        check("a used challenge is refused", user.api("POST", "/api/hydra/logout", done)[0] == 410)

        # --- logout from an app the user is signed in to needs no extra step
        page = user.follow(authorize_url(client_id))
        check("after the logout the app asks for a login", up.urlparse(page).path == "/login", page[:80])
        check("user signs in again", user.login(user_name, user_pw) == 200)
        status, res = user.api("POST", "/api/hydra/login/complete", {"login_challenge": query(page, "login_challenge")})
        code = query(user.follow(res["redirect_to"]), "code")
        status, tokens = token(client_id, secret, grant_type="authorization_code", code=code, redirect_uri=CALLBACK)
        check("code exchanged after the new login", status == 200, status)
        bearer = {"Authorization": "Bearer " + tokens["access_token"]}
        hint = "?" + up.urlencode({"id_token_hint": tokens["id_token"], "post_logout_redirect_uri": CALLBACK, "state": "bye"})
        page = user.follow(logout + hint)
        check("app logout returns to the app without a question",
              page.startswith(CALLBACK) and query(page, "state") == "bye", page[:80])
        check("app logout ends the Kratos session", user.api("GET", "/api/me")[0] == 401)

        # --- freezing a user cuts tokens and sign-in
        check("access token works before the freeze", Browser().call("GET", HYDRA + "/userinfo", **bearer)[0] == 200)
        status, res = admin.api("PATCH", f"/api/admin/users/{user_id}", {"state": "inactive"})
        check("user frozen", status == 200 and res["user"]["state"] == "inactive" and not res["warnings"], res)
        check("access token is revoked", Browser().call("GET", HYDRA + "/userinfo", **bearer)[0] == 401)
        status, _ = token(client_id, secret, grant_type="refresh_token", refresh_token=tokens["refresh_token"])
        check("refresh token is revoked", status in (400, 401), status)
        check("frozen user cannot sign in", Browser().login(user_name, user_pw) != 200)
    finally:
        if user_id:
            check("user deleted", admin.api("DELETE", f"/api/admin/users/{user_id}")[0] in (200, 204))
        if client_id:
            check("client deleted", admin.api("DELETE", f"/api/admin/clients/{client_id}")[0] == 204)
        subprocess.run([*COMPOSE, "exec", "-T", "kratos", "kratos", "delete", "identity", admin_id, "-e",
                        "http://127.0.0.1:4434"], check=True, capture_output=True, stdin=subprocess.DEVNULL)
    print("\nall end-to-end checks passed")


if __name__ == "__main__":
    main()
