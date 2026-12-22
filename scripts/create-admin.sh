#!/usr/bin/env bash
# Creates the first administrator in the local example stack and prints a
# one-time recovery link. Later administrators are created in the portal.
set -euo pipefail
cd "$(dirname "$0")/.."

email=${1:?usage: create-admin.sh EMAIL USERNAME}
username=${2:?usage: create-admin.sh EMAIL USERNAME}
role=${ADMIN_ROLE_NAME:-admin}
for value in "$email" "$username" "$role"; do
  [[ $value =~ ^[A-Za-z0-9@._+-]+$ ]] || { echo "unsupported character in: $value" >&2; exit 1; }
done

# The admin API is not published to the host, so call it inside the container.
kratos() {
  docker compose -f docker-compose.example.yml exec -T kratos \
    wget -qO- --header 'Content-Type: application/json' --post-data "$2" "http://127.0.0.1:4434$1"
}

identity=$(kratos /admin/identities "{\"schema_id\":\"default\",\"state\":\"active\",\"traits\":{\"email\":\"$email\",\"username\":\"$username\"},\"metadata_public\":{\"role\":\"$role\",\"apps\":[]}}")
id=$(grep -oE '"id":"[0-9a-f-]{36}"' <<<"$identity" | head -1 | cut -d'"' -f4)
link=$(kratos /admin/recovery/link "{\"identity_id\":\"$id\",\"expires_in\":\"1h\"}" | grep -oE '"recovery_link":"[^"]+"' | cut -d'"' -f4 | sed 's/\\u0026/\&/g')

echo "Administrator $username created. Open this link within one hour (it works once):"
echo "$link"
