<img src="assets/icon.svg" width="64" height="64" alt="">

# Geek-Auth

A self-hosted sign-in, account and administration portal for people who run [Ory Kratos](https://github.com/ory/kratos) and [Ory Hydra](https://github.com/ory/hydra), in one small container.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/sign-in-dark.webp">
  <img src="docs/images/sign-in-light.webp" alt="Sign-in page with the choice between a passkey and a password, next to a drawing of a camera aperture">
</picture>

* **Sign-in:** passkeys first, password by e-mail or username, TOTP and recovery codes as a second step.
* **Account:** profile, passkeys, TOTP, recovery codes, password, active sessions.
* **OIDC bridge:** login, consent and logout for Hydra. One Kratos session signs the user in to every Hydra client without another screen. Consent is skipped for trusted clients and shown for the rest.
* **Admin:** users (create, roles, apps, freeze, revoke, recover, delete) and Hydra OIDC clients.
* Turkish and English, light and dark themes, no external requests for fonts or scripts.

A single static Go binary with an embedded React app. It has no database: Kratos and Hydra hold all state.

## Screenshots

| Account security: passkeys, authenticator app, recovery codes | Consent: what an app that is not trusted will receive |
| --- | --- |
| <img src="docs/images/account-security.webp" width="420" alt="Security tab of an account with one passkey, an authenticator app and recovery codes, all switched on"> | <img src="docs/images/consent.webp" width="420" alt="Consent page on which the app Field Notes asks for the account ID, email address, name, offline access and role, with Deny and Allow buttons"> |

| Recovery with a code sent by e-mail | Confirmation when no connected app vouches for a sign-out |
| --- | --- |
| <img src="docs/images/recovery.webp" width="420" alt="Recovery page asking for the six-digit code that was sent by email"> | <img src="docs/images/sign-out-confirmation.webp" width="420" alt="Page asking whether to sign out, naming the signed-in account, with the buttons Stay signed in and Sign out"> |

<img src="docs/images/administration-phone.webp" width="280" alt="Administration on a phone: search, role and status filters, and a list of people with their role, apps, status and creation date">

Administration on a phone. All people and apps in these pictures are invented.

## Try it locally

Needs Docker with Compose. Ports 8080, 4433, 4444 and 8025 must be free on localhost.

```sh
cp .env.example .env
sed -i "s/^KRATOS_SECRETS_COOKIE=.*/KRATOS_SECRETS_COOKIE=$(openssl rand -hex 16)/
        s/^KRATOS_SECRETS_CIPHER=.*/KRATOS_SECRETS_CIPHER=$(openssl rand -hex 16)/
        s/^HYDRA_SECRETS_SYSTEM=.*/HYDRA_SECRETS_SYSTEM=$(openssl rand -hex 16)/" .env
docker compose -f docker-compose.example.yml up --build -d
scripts/create-admin.sh admin@example.com admin
```

The last command prints a one-time link that signs the first administrator in and lets them register a passkey or set a password. Then open <http://localhost:8080/admin>. Use `localhost`, not `127.0.0.1`: cookies and passkeys are bound to the name.

The example runs Kratos and Hydra with `--dev` over plain HTTP. It is for evaluation only.

## Configuration

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `PORTAL_PUBLIC_URL` | yes | | Address of this portal, e.g. `https://auth.example.com` |
| `KRATOS_PUBLIC_URL` | yes | | Kratos public API as the browser sees it, e.g. `https://id.example.com` |
| `KRATOS_INTERNAL_URL` | yes | | Kratos public API from inside the network, e.g. `http://ory-kratos:4433` |
| `KRATOS_ADMIN_URL` | yes | | Kratos admin API, e.g. `http://ory-kratos:4434` |
| `HYDRA_ADMIN_URL` | yes | | Hydra admin API, e.g. `http://ory-hydra:4445` |
| `PORTAL_BRAND_NAME` | no | `Identity Portal` | Name shown in the interface |
| `TRUSTED_OIDC_CLIENTS` | no | empty | Comma-separated client ids that skip consent, or `*` for all |
| `ADMIN_ROLE_NAME` | no | `admin` | Value of `metadata_public.role` that grants admin access |
| `LISTEN_ADDR` | no | `:8080` | Listen address |
| `LOG_LEVEL` | no | `info` | `debug`, `info`, `warn` or `error` |

## Production

The image runs as `10001:10001`, needs no writable path and no capabilities:

```yaml
services:
  geek-auth:
    image: ghcr.io/OWNER/geek-auth:latest # better: pin a digest
    user: "10001:10001"
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    environment:
      PORTAL_PUBLIC_URL: https://auth.example.com
      KRATOS_PUBLIC_URL: https://id.example.com
      KRATOS_INTERNAL_URL: http://ory-kratos:4433
      KRATOS_ADMIN_URL: http://ory-kratos:4434
      HYDRA_ADMIN_URL: http://ory-hydra:4445
```

Requirements outside the container:

1. **TLS** in front of the portal, Kratos public and Hydra public.
2. **Shared parent domain.** The portal reads the Kratos session cookie, so both need the same parent: set `session.cookie.domain` and `cookies.domain` to `example.com` in Kratos.
3. **Private admin APIs.** Kratos `:4434` and Hydra `:4445` have no authentication. Only the portal should reach them; never route them through the public proxy.
4. **Kratos** (`examples/kratos/kratos.yml` is a full example)
   * `serve.public.cors`: `allowed_origins` contains exactly the portal origin, `allow_credentials: true`, methods include `DELETE`.
   * `ui_url` of login, settings, recovery and error point to `/login`, `/settings`, `/recovery` and `/error` on the portal.
   * `selfservice.allowed_return_urls` lists the portal and every first-party app that uses `return_to`. Kratos is the only validator of `return_to`.
   * `passkey.config.rp.id` is the parent domain and `origins` contains the portal origin. Changing `rp.id` later invalidates every passkey.
   * `session.whoami.required_aal: highest_available`, so that an enrolled second factor is really enforced.
     Stock Kratos then asks for the second factor after a passkey login too; [`kratos/`](kratos/README.md) has an optional patched image that does not.
   * The identity schema has string traits `email`, `username` and `name` (`examples/kratos/identity.schema.json`).
   * Enable the `link` method for one-click admin recovery links. Without it the portal uses the `code` method and shows a link plus a code.
5. **Hydra:** `urls.login`, `urls.consent` and `urls.logout` point to `/hydra/login`, `/hydra/consent` and `/hydra/logout` on the portal.
6. **Rate limiting** for the Kratos public API in the reverse proxy; see below.

Run one replica, or use sticky sessions: the key that signs the short-lived re-authentication marker lives in process memory. After a restart, a user in the middle of a `prompt=login` request signs in once more.

### Rate limiting

Open-source Kratos does not limit password attempts: no lockout, no delay, no per-client counter. Geek-Auth cannot do it either. The browser submits passwords and codes directly to the Kratos public API, so they never pass through the portal, which has no limiter of its own. Without a limit in the reverse proxy, an attacker can guess as fast as Kratos can hash.

[`examples/traefik/kratos-rate-limit.yml`](examples/traefik/kratos-rate-limit.yml) is a Traefik file-provider example. It allows each client address 20 submissions at once and then 10 a minute on the sign-in, recovery and verification submission routes, together. Starting a flow, session checks and settings are not limited. Tested with Traefik 3.6; use 3.4.1 or newer, because older versions do not normalise encoded paths before matching.

The limit is only as good as the header it is keyed on:

* **Traefik faces the internet:** keep `X-Real-Ip`. Traefik drops the value a client sends and sets the connection's address, as long as `forwardedHeaders.insecure` is off and `forwardedHeaders.trustedIPs` lists only your own proxies.
* **Behind a CDN or another proxy:** `X-Real-Ip` may then be the proxy's address, shared by all users. Use the header in which that proxy sends the client address, for example `CF-Connecting-IP`, and make sure that the origin accepts connections from that proxy only. Traefik does not protect other headers, so a client that reaches it directly could invent a new address for every request.

If the header is missing, all such requests share one allowance. People behind one office or mobile address share one too, so raise `burst` if many of them sign in at the same time. The limit slows down one address, not a distributed attack; passkeys and a second factor help there.

The limiter answers 429 itself, before Kratos could add its CORS headers, and a browser hides such an answer from the portal. The example therefore puts a headers middleware *before* the limiter; replace `https://auth.example.com` there with your portal's origin and any other origin in `serve.public.cors` of Kratos. The portal then says that there were too many attempts and, from `Retry-After`, how long to wait. Without those headers it cannot tell a refused attempt from a lost connection, and its message names both.

### Signing out from connected apps

An app that sends the browser to Hydra's `end_session_endpoint` with the user's `id_token_hint` signs the user out without another screen. Without the hint, or with one of a different user, the portal asks first: any site could have sent that request. Apps whose logout link has no hint keep working with one extra click.

### Health

* `/livez`: the process answers. Used by the container health check.
* `/healthz`: also reports Kratos and Hydra; 503 if either is unavailable. Use it for monitoring, not for restarts.

### Claims

Hydra ID tokens and UserInfo carry `email` and `email_verified` (scope `email`), `preferred_username` and `name` (scope `profile`), and always `role` and `apps` from `metadata_public`. Applications should identify users by `sub`, not by e-mail or username.

## Security model

* **Kratos is the only authority.** Every request that needs a user asks Kratos `whoami`. Hydra's remembered login never replaces a live Kratos session, so revoking a session ends SSO at once.
* **Fail closed.** If Kratos cannot answer, protected routes answer 502/503.
* **Admin API:** active session, then the admin role, then an exact `Origin`/`Referer` match for every mutation. Administrators cannot demote, freeze or delete themselves.
* **Sign-out needs proof or a click.** The portal ends a session on its own only if Hydra verified an ID token of the same user. Every other logout request gets a confirmation page, and the confirming `POST` needs the portal's exact `Origin`/`Referer`.
* **Forced re-authentication** (`prompt=login`, `max_age`) is checked against the time of the Kratos login. Hydra does not verify this itself, and the `auth_time` it puts into ID tokens is the moment the portal accepted the request, not of the Kratos login.
* **Revocation reaches tokens.** Freezing or deleting a user, revoking sessions, or changing role or apps also revokes the user's Hydra sessions and tokens. Self-contained JWT access tokens stay valid until they expire; Hydra's default is opaque tokens.
* **Secrets:** a client secret is shown once and never stored. Logs contain no query strings, cookies, secrets, recovery links or e-mail addresses. Admin changes produce an audit line with ids only.
* **Browser:** strict CSP without inline code, `X-Frame-Options: DENY`, `no-referrer`, no third-party requests.

Please report vulnerabilities through GitHub's private vulnerability reporting, not in a public issue.

## Development

Go 1.26 and Node 26, the versions that the Dockerfile and CI use.

```sh
cd web && npm ci && npm run build && cd ..   # the Go build embeds web/dist
go test -race ./... && go vet ./...
cd web && npm run lint && npm run typecheck && npm test
```

[`docs/api.md`](docs/api.md) is the contract between backend and frontend. [`AGENTS.md`](AGENTS.md) describes the layout and the rules for contributors and coding agents.

## License

[Apache-2.0](LICENSE)
