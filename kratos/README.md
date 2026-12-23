# Kratos with two-factor passkeys (optional)

Stock Kratos v1.3.1 treats a passkey as one factor. With `required_aal: highest_available`, a user who enrolled an authenticator app is asked for a code even after signing in with a passkey, and no setting changes that.

`passkey-aal2.patch` changes one thing: a passkey login in which the authenticator verified the user (PIN, fingerprint or face) counts as two factors (AAL2).

| Sign-in | Second factor when one is enrolled |
| --- | --- |
| Passkey, user verified | not asked |
| Passkey or security key without user verification | asked |
| Password, recovery code or link | asked |

The rule lives in Kratos, so the portal and every application that calls `whoami` see the same result. Do **not** set `required_aal: aal1` instead: that removes the second factor from password sign-ins too.

Image: `ghcr.io/gokhanofficial/geek-auth-kratos:v1.3.1-geek-auth.1`, a drop-in replacement for `oryd/kratos:v1.3.1`. It is built without SQLite, so it needs PostgreSQL, MySQL or CockroachDB. The database schema is unchanged; returning to the official image only brings the extra prompt back.

When upgrading Kratos, update the commit and base digest in `Dockerfile`, the tag in `.github/workflows/kratos-image.yml`, and make sure the patch still applies.

Kratos is © Ory Corp, licensed under Apache-2.0. This is not an official Ory build.
