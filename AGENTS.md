# Working on Geek-Auth

Portal for Ory Kratos (identities, sessions) and Ory Hydra (OIDC). One Go binary serves the API, the Hydra bridge and the embedded React app. There is no database.

## Layout

| Path | Content |
| --- | --- |
| `cmd/geek-auth/` | Entry point; `geek-auth healthcheck` for the container |
| `internal/config/` | Environment parsing and validation |
| `internal/ory/` | Typed Kratos and Hydra clients |
| `internal/server/` | Router, middleware, handlers, SPA serving |
| `web/` | React 19 + Vite + Tailwind v4; `web/embed.go` embeds `web/dist` |
| `docs/api.md` | HTTP contract and verified Ory behaviour. Change it first |
| `examples/`, `docker-compose.example.yml` | Local evaluation stack |
| `kratos/` | Optional patched Kratos: a user-verified passkey counts as two factors |
| `scripts/` | First admin, hardened image smoke test, end-to-end check |

The browser talks to Kratos public directly (CORS, cookies) for login, settings and recovery. It never talks to an admin API. The backend only reads the session and calls the admin APIs.

## Rules

* **Public repository.** Only RFC 2606 names (`example.com`), fake data, no real domains, e-mail addresses, host names or secrets, also in tests, docs and commit messages. Everything site-specific is an environment variable.
* **Fail closed.** An upstream error is never "no restriction". Keep the check order: session, role, origin, input.
* **Never log** cookies, passwords, secrets, tokens, challenges, recovery links, e-mail addresses or query strings.
* **Hydra `skip` is not a login.** Always require a live Kratos session with the same subject.
* **A logout request is not consent to log out.** Skip the confirmation page only for `rp_initiated` with a client and the subject of the live Kratos session (or no session at all).
* **`return_to` and upstream redirects:** the frontend never follows a URL taken from the query string. Kratos validates `return_to`.
* `metadata_public` may hold keys the portal does not know. Patch single keys; never replace the object.
* CSP allows no inline scripts or styles and no third-party origin. Do not weaken it.
* Interface text lives in the typed TR/EN dictionary; both languages change together.
* GitHub Actions are pinned to a commit SHA, base images to a digest.
* Security checks need a test that fails when the check is removed: assert that the upstream call did *not* happen.

## Checks

```sh
gofmt -l cmd internal web/embed.go   # prints nothing
go vet ./... && go test -race ./... && go build ./cmd/geek-auth
cd web && npm run lint && npm run typecheck && npm test && npm run build
docker build -t geek-auth:local . && scripts/smoke-image.sh geek-auth:local
```

`scripts/e2e.py` drives real Kratos and Hydra containers through a complete OIDC login and logout. CI runs it against `docker-compose.example.yml`; run it yourself after changing the bridge or upgrading Ory.
