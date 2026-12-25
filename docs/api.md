# HTTP contract

The single source of truth between the Go backend and the React frontend.
Change this file first, then both sides.

All JSON responses use `Cache-Control: no-store`. Errors always look like:

```json
{ "error": { "code": "forbidden", "message": "Human readable, English, no secrets" } }
```

The frontend localises by `code`; `message` is a developer hint only.

| Status | `code` values |
| --- | --- |
| 400 | `invalid_request`, `invalid_challenge`, `validation_failed` |
| 401 | `unauthenticated` |
| 403 | `forbidden`, `origin_mismatch`, `aal2_required`, `reauth_required`, `subject_mismatch` |
| 404 | `not_found` |
| 409 | `self_lockout`, `conflict` |
| 410 | `challenge_expired` (Hydra says the challenge was already used or is unknown) |
| 413 / 415 | `payload_too_large` / `unsupported_media_type` |
| 500 | `internal_error` |
| 502 / 503 | `upstream_error` / `upstream_unavailable` |

## Mutation rules

Every `POST`, `PUT`, `PATCH` and `DELETE` under `/api/`:

* needs an `Origin` whose scheme, host and port equal `PORTAL_PUBLIC_URL`. If `Origin` is absent, `Referer` is checked the same way. Neither present, or `Origin: null`: 403 `origin_mismatch`.
* needs `Content-Type: application/json` when it has a body; the body limit is 64 KiB; unknown JSON fields are rejected.

Check order for admin endpoints: session (401 / 403 `aal2_required`) → role (403 `forbidden`) → origin (403 `origin_mismatch`) → input. If Kratos cannot answer, the request fails with 502/503; it never passes.

## Public

### `GET /api/config`
```json
{ "brand_name": "Identity Portal", "public_url": "https://auth.example.com", "kratos_public_url": "https://id.example.com" }
```
No trailing slash on URLs.

### `GET /api/me`
200, 401 `unauthenticated`, or 403 `aal2_required` (session exists but Kratos wants a second factor).
```json
{
  "session": { "id": "uuid", "aal": "aal1", "authenticated_at": "RFC3339", "expires_at": "RFC3339", "methods": ["passkey"] },
  "identity": { "id": "uuid", "email": "ada@example.com", "email_verified": true, "username": "ada", "name": "Ada Example" },
  "traits": {},
  "metadata_public": { "role": "admin", "apps": ["vault"] },
  "role": "admin",
  "apps": ["vault"],
  "is_admin": true
}
```
`name` accepts a string trait or a `{first,last}` object; missing values are `""`; `apps` is always an array, `traits` and `metadata_public` always objects; `role` is `""` when none is assigned (the admin user list shows `"user"` in that case).

### `GET /healthz`, `GET /livez`
`/healthz` → 200 `{"status":"ok","checks":{"kratos":"ok","hydra":"ok"}}`, or 503 with `"status":"degraded"` and `"unavailable"` for the failing check. The result is cached for a few seconds. `/livez` → 200 `{"status":"ok"}` with no dependency; the container health check uses it.

## Hydra bridge

### `GET /hydra/login?login_challenge=`
Browser endpoint; answers with redirects.

* active Kratos session, fresh enough → accept, 302 to Hydra's `redirect_to`
* no session → 302 `/login?login_challenge=…`
* session needs AAL2 → 302 `/login?login_challenge=…&aal=aal2`
* re-authentication demanded (`prompt=login`, `max_age` exceeded, an opaque `request`/`request_uri`, or an authorization request sent by POST, whose parameters Hydra does not report) → 302 `/login?login_challenge=…&refresh=true`. One login made after the challenge was first seen satisfies the demand, also for `max_age=0`; a signed, short-lived cookie per challenge records that moment
* Hydra remembers another subject (`skip=true`, different identity) → revoke that Hydra login session by `sid` and 302 to the original `request_url`. This comes before the re-authentication rule, which then applies to the restarted request
* `prompt=none` and no usable session → reject with `login_required`, 302 to `redirect_to`
* invalid or used challenge / upstream failure → 302 `/error?code=challenge_expired` (or `invalid_challenge`, `upstream_unavailable`)

Hydra's own `skip` never replaces a Kratos session: a revoked Kratos session always means a new login.

### `GET /api/hydra/login?login_challenge=`
No session needed. For the "Continue to …" badge.
```json
{ "client": { "id": "…", "name": "Vaultwarden", "uri": "https://vault.example.com" } }
```
`name` falls back to the client id, without invisible or bidirectional control characters and cut to 80 characters; `uri` is `""` unless it is http(s).

### `POST /api/hydra/login/complete`
`{"login_challenge":"…"}` → 200 `{"redirect_to":"…"}`; 401 `unauthenticated`; 403 `aal2_required` / `reauth_required`; 410 `challenge_expired`.

### `GET /hydra/consent?consent_challenge=`
Requires a Kratos session of the same subject. `skip` or trusted client → accept, 302. Otherwise 302 `/consent?consent_challenge=…`. Missing session or subject mismatch → reject with `login_required`, 302.

### `GET /api/hydra/consent?consent_challenge=`
```json
{
  "client": { "id": "…", "name": "…", "uri": "", "policy_uri": "", "tos_uri": "" },
  "scopes": ["openid", "email"],
  "identity": { "email": "…", "name": "…", "username": "…" }
}
```
401 / 403 `aal2_required`, `subject_mismatch` / 410.

### `POST /api/hydra/consent`
`{"consent_challenge":"…","action":"accept"|"reject","remember":false}` → 200 `{"redirect_to":"…"}`

### `GET /hydra/logout?logout_challenge=`
Ends the sign-in only when the request is known to be genuine, and asks otherwise.

* Hydra reports `rp_initiated` with a `client` (it verified a signed `id_token_hint`), and the live Kratos session belongs to the same subject or there is none → accept, revoke that Kratos session, 302 to `redirect_to`
* anything else (no hint, a hint for another subject, a session that still needs AAL2) → 302 `/logout?logout_challenge=…`; nothing is changed
* Kratos cannot answer, invalid or used challenge → 302 `/error?code=…`; nothing is changed

### `GET /api/hydra/logout?logout_challenge=`
No session needed: Hydra may remember a login after the Kratos session ended.
```json
{ "identity": { "email": "…", "name": "…", "username": "…" } }
```
`identity` is the signed-in account, or `null` without a usable session. 410 `challenge_expired`.

### `POST /api/hydra/logout`
`{"logout_challenge":"…"}` → accepts the logout, revokes the caller's current Kratos session (whatever its subject, because the page named that account) and answers 200 `{"redirect_to":"…"}`. There is no call for "stay signed in": an unanswered challenge has no effect.

### Claims (ID token and UserInfo)
| Claim | Source | Condition |
| --- | --- | --- |
| `email`, `email_verified` | `traits.email`, matching `verifiable_addresses[].verified` | `email` scope |
| `preferred_username`, `name` | `traits.username`, `traits.name` | `profile` scope |
| `role`, `apps` | `metadata_public.role`, `metadata_public.apps` | always (`apps` defaults to `[]`, `role` omitted if empty) |

`page_size` in both admin lists is 1 to 250 and `page_token` at most 1024 characters (400 `validation_failed` otherwise).

## Admin: users

User object:
```json
{
  "id": "uuid", "state": "active", "email": "…", "email_verified": false, "username": "…", "name": "…",
  "role": "user", "apps": ["vault"], "created_at": "RFC3339", "updated_at": "RFC3339", "is_self": false
}
```

| Endpoint | Notes |
| --- | --- |
| `GET /api/admin/users?q=&state=&role=&page_token=&page_size=` | `{"users":[…],"next_page_token":"","truncated":false}`. With any filter the server scans the directory up to a cap and matches id, e-mail, username and name case-insensitively; `truncated` is true when the cap was hit. |
| `POST /api/admin/users` | `{"email","username","name","password"?,"role":"admin"\|"user","apps":[],"send_recovery_link":bool}` → 201 `{"user":{…},"recovery":{"link":"…","code":"","expires_at":"…"}\|null}`. Exactly one of `password` and `send_recovery_link: true`. If the user was created but the link failed: 201, `recovery: null`, `warnings: ["recovery_failed"]`. |
| `GET /api/admin/users/{id}` | `{"user":{…}}` |
| `PATCH /api/admin/users/{id}` | Any of `email`, `username`, `name`, `role`, `apps`, `state` (`active`/`inactive`). An empty `username` or `name` removes the trait. Other `metadata_public` keys and traits are preserved. → `{"user":{…},"warnings":[]}` |
| `DELETE /api/admin/users/{id}` | 204 |
| `DELETE /api/admin/users/{id}/sessions` | → 200 `{"warnings":[]}` |
| `POST /api/admin/users/{id}/recovery` | → `{"recovery":{…}}` |

* Self-lockout: changing your own `role` away from the admin role, setting yourself `inactive`, or deleting yourself → 409 `self_lockout`.
* Deactivating, deleting, revoking sessions, and changing `role` or `apps` also revoke the subject's Hydra login and consent sessions (hence its refresh and access tokens). If that second step fails the response carries `warnings: ["hydra_revoke_failed"]` (or `kratos_revoke_failed`); for a DELETE that would answer 204, 200 with `{"warnings":[…]}`.
* `role` accepts the configured `ADMIN_ROLE_NAME` as `"admin"` and `"user"`. On the wire the admin role is always reported as its real value in `role`.
* Kratos uniqueness conflicts → 409 `conflict`; password policy or schema errors → 400 `validation_failed`.

## Admin: OIDC clients

Client object (never contains `client_secret` or `registration_access_token`):
```json
{
  "client_id": "…", "client_name": "…", "client_uri": "", "redirect_uris": [], "post_logout_redirect_uris": [],
  "grant_types": ["authorization_code"], "response_types": ["code"], "scope": "openid email profile",
  "token_endpoint_auth_method": "client_secret_basic", "skip_consent": false,
  "trusted": false, "created_at": "RFC3339", "updated_at": "RFC3339"
}
```

| Endpoint | Notes |
| --- | --- |
| `GET /api/admin/clients?page_token=&page_size=` | `{"clients":[…],"next_page_token":""}` |
| `POST /api/admin/clients` | `client_name`, `client_id`?, `client_uri`?, `redirect_uris`, `post_logout_redirect_uris`?, `grant_types`, `scope`, `token_endpoint_auth_method` (`client_secret_basic`, `client_secret_post`, `none`), `skip_consent`? → 201 `{"client":{…},"client_secret":"…"}` (`""` for `none`). The only response that ever contains the secret. |
| `GET /api/admin/clients/{id}` | `{"client":{…}}` |
| `PATCH /api/admin/clients/{id}` | Any create field except `client_id`; only sent fields change → `{"client":{…}}` |
| `DELETE /api/admin/clients/{id}` | 204 |

Validation applies to the fields a request sends, so clients created by other tools stay editable. Redirect URIs are absolute, without fragment, wildcard or user info; `https`, `http` only for `localhost`/`127.0.0.1`/`[::1]`, or a reverse-domain custom scheme (contains a dot) for native apps. Grant types: `authorization_code`, `refresh_token`, `client_credentials`. `authorization_code` needs at least one redirect URI; `client_credentials` cannot be combined with auth method `none`. `response_types` is derived.

# Ory behaviour verified against Kratos v1.3.1 and Hydra v2.3.0

* The browser calls Kratos directly at `kratos_public_url` with `credentials: "include"` and `Accept: application/json`; flows then come back as JSON instead of redirects.
* `GET /self-service/login/browser[?refresh=true][&aal=aal2][&return_to=…]`. With a valid session and no `refresh`: 400, `error.id = session_already_available`. A disallowed `return_to`: 400, `error.id = self_service_flow_return_to_forbidden`. Kratos is the only validator of `return_to`; use the flow's own `return_to` after success.
* Login nodes: `csrf_token`, `identifier`, `password`; `passkey_challenge` (value is JSON `{"publicKey":{challenge,timeout,rpId,userVerification}}`, base64url fields), hidden `passkey_login` to fill with the assertion JSON, submitted as `method: "passkey"`. AAL2: `totp_code` (`method: "totp"`), `lookup_secret` (`method: "lookup_secret"`).
* Wrong credentials: 400 with a complete flow, errors in `ui.messages[]` or `node.messages[]` (`id` is stable, e.g. `4000006`), and a **new** `csrf_token`.
* 410 = flow expired, 403 with `error.id` `session_refresh_required` or `session_aal2_required`, 422 `browser_location_change_required` with `redirect_browser_to`.
* Settings nodes: `traits.*` (`method: "profile"`), `password`, `totp_qr` (data:image/png), `totp_secret_key`, `totp_code`, `totp_unlink`, `lookup_secret_reveal|regenerate|confirm|disable`, `lookup_secret_codes`, `passkey_create_data` (JSON `{"publicKey":…}`), `passkey_settings_register` (fill with attestation JSON), `passkey_remove` (one submit per credential, `value` is the id).
* `GET /sessions` lists the *other* sessions, `DELETE /sessions` revokes all others, `DELETE /sessions/{id}` one. `GET /self-service/logout/browser` returns `logout_url`.
* Hydra challenges are long (about 2 KB). Never log them.
* `whoami`: 401 without session, 403 `error.id = session_aal2_required` when a second factor is pending.
* `POST /admin/recovery/link` returns `{recovery_link, expires_at}` when the link strategy is enabled; `POST /admin/recovery/code` returns `{recovery_link, recovery_code, expires_at}` and lands on `/recovery?flow=…`.
* Hydra JSON Patch on a client keeps its secret. `DELETE /admin/oauth2/auth/sessions/login?sid=…` clears `skip`; `DELETE /admin/oauth2/auth/sessions/consent?subject=…&all=true` revokes tokens.
* A successful save in one settings method discards what another method has pending in the same flow (unconfirmed recovery codes, a passkey challenge), so the frontend uses one flow per method.
* A wrong recovery code answers 200 with the flow and an error message. Recovery flows created by an administrator have no `csrf_token` node.
