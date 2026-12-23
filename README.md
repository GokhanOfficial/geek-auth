<img src="assets/icon.svg" width="64" height="64" alt="">

# Geek-Auth

A self-hosted portal for [Ory Kratos](https://github.com/ory/kratos) and [Ory Hydra](https://github.com/ory/hydra): sign-in, account and security settings, the OIDC login/consent/logout bridge, and an admin panel, in one small container.

* **Sign-in:** passkeys first, password by e-mail or username, TOTP and recovery codes as a second step.
* **Account:** profile, passkeys, TOTP, recovery codes, password, active sessions.
* **OIDC bridge:** one Kratos session signs the user in to every Hydra client without another screen. Consent is skipped for trusted clients and shown for the rest.
* **Admin:** users (create, roles, apps, freeze, revoke, recover, delete) and Hydra OIDC clients.
* Turkish and English, light and dark themes, no external requests for fonts or scripts.

A single static Go binary with an embedded React app. It has no database: Kratos and Hydra hold all state.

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
6. **Rate limiting** for the Kratos public API in the reverse proxy. The browser sends passwords and codes directly to Kratos, and open-source Kratos does not throttle them.

Run one replica, or use sticky sessions: the key that signs the short-lived re-authentication marker lives in process memory. After a restart, a user in the middle of a `prompt=login` request signs in once more.

### Health

* `/livez`: the process answers. Used by the container health check.
* `/healthz`: also reports Kratos and Hydra; 503 if either is unavailable. Use it for monitoring, not for restarts.

### Claims

Hydra ID tokens and UserInfo carry `email` and `email_verified` (scope `email`), `preferred_username` and `name` (scope `profile`), and always `role` and `apps` from `metadata_public`. Applications should identify users by `sub`, not by e-mail or username.

## Security model

* **Kratos is the only authority.** Every request that needs a user asks Kratos `whoami`. Hydra's remembered login never replaces a live Kratos session, so revoking a session ends SSO at once.
* **Fail closed.** If Kratos cannot answer, protected routes answer 502/503.
* **Admin API:** active session, then the admin role, then an exact `Origin`/`Referer` match for every mutation. Administrators cannot demote, freeze or delete themselves.
* **Forced re-authentication** (`prompt=login`, `max_age`) is checked against the time of the Kratos login. Hydra does not verify this itself, and the `auth_time` it puts into ID tokens is the moment the portal accepted the request, not of the Kratos login.
* **Revocation reaches tokens.** Freezing or deleting a user, revoking sessions, or changing role or apps also revokes the user's Hydra sessions and tokens. Self-contained JWT access tokens stay valid until they expire; Hydra's default is opaque tokens.
* **Secrets:** a client secret is shown once and never stored. Logs contain no query strings, cookies, secrets, recovery links or e-mail addresses. Admin changes produce an audit line with ids only.
* **Browser:** strict CSP without inline code, `X-Frame-Options: DENY`, `no-referrer`, no third-party requests.

Please report vulnerabilities through GitHub's private vulnerability reporting, not in a public issue.

## Development

Go 1.26 and Node 22.

```sh
cd web && npm ci && npm run build && cd ..   # the Go build embeds web/dist
go test -race ./... && go vet ./...
cd web && npm run lint && npm run typecheck && npm test
```

[`docs/api.md`](docs/api.md) is the contract between backend and frontend. [`AGENTS.md`](AGENTS.md) describes the layout and the rules for contributors and coding agents.

## License

[Apache-2.0](LICENSE)
