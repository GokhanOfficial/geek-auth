#!/usr/bin/env bash
# Starts the image with the production hardening flags and without any Ory
# service, then checks liveness, headers, the embedded UI and fail-closed auth.
set -euo pipefail

image=${1:?usage: smoke-image.sh IMAGE}
name="geek-auth-smoke-$$"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT

docker run -d --name "$name" \
  --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  --user 10001:10001 --memory 64m --pids-limit 128 -p 127.0.0.1::8080 \
  -e PORTAL_PUBLIC_URL=https://auth.example.com \
  -e KRATOS_PUBLIC_URL=https://id.example.com \
  -e KRATOS_INTERNAL_URL=http://127.0.0.1:1 \
  -e KRATOS_ADMIN_URL=http://127.0.0.1:1 \
  -e HYDRA_ADMIN_URL=http://127.0.0.1:1 \
  "$image" >/dev/null

base="http://$(docker port "$name" 8080/tcp)"
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
expect() {
  if [ "$2" != "$3" ]; then
    echo "FAIL $1: expected $2, got $3" >&2
    docker logs "$name" >&2
    exit 1
  fi
  echo "ok   $1"
}

for _ in $(seq 30); do
  [ "$(status "$base/livez" || true)" = 200 ] && break
  sleep 0.2
done

expect "liveness" 200 "$(status "$base/livez")"
expect "container health command" 0 "$(docker exec "$name" /geek-auth healthcheck >/dev/null 2>&1; echo $?)"
expect "health is degraded without Ory" 503 "$(status "$base/healthz")"
expect "embedded UI" 200 "$(status "$base/login")"
expect "session check fails closed" 503 "$(status -H 'Cookie: ory_kratos_session=x' "$base/api/me")"
expect "admin API fails closed" 503 "$(status -H 'Cookie: ory_kratos_session=x' "$base/api/admin/users")"
headers=$(curl -s -D - -o /dev/null "$base/login" | tr -d '\r')
grep -qi '^x-frame-options: DENY$' <<<"$headers" || { echo "FAIL security headers" >&2; exit 1; }
grep -qi "^content-security-policy: .*frame-ancestors 'none'" <<<"$headers" || { echo "FAIL CSP" >&2; exit 1; }
echo "ok   security headers"
docker stats --no-stream --format 'memory {{.MemUsage}}' "$name"
