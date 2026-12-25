#!/usr/bin/env bash
# Shared implementation for start-e2e.sh, test-e2e.sh and stop-e2e.sh.
set -euo pipefail

E2E_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
E2E_ENGINE="${E2E_ENGINE:-podman}"
export E2E_PROJECT="${E2E_PROJECT:-esa-e2e}"
export E2E_ADMIN_KEY="${E2E_ADMIN_KEY:-e2e-local-admin-key}"
export E2E_RABBITMQ_USER="${E2E_RABBITMQ_USER:-e2e}"
export E2E_RABBITMQ_PASSWORD="${E2E_RABBITMQ_PASSWORD:-e2e-local-password}"
export E2E_FRONTEND_PORT="${E2E_FRONTEND_PORT:-18080}"
export E2E_OVERLAY_PORT="${E2E_OVERLAY_PORT:-19090}"
export E2E_RABBITMQ_MANAGEMENT_PORT="${E2E_RABBITMQ_MANAGEMENT_PORT:-15673}"
export E2E_KOLLEKT_API_PORT="${E2E_KOLLEKT_API_PORT:-18082}"
export E2E_KOLLEKT_WEB_PORT="${E2E_KOLLEKT_WEB_PORT:-18081}"
# Remote monitoring: E2E_BIND=0.0.0.0 E2E_PUBLIC_HOST=<reachable IP or DNS name>.
export E2E_PUBLIC_HOST="${E2E_PUBLIC_HOST:-localhost}"
export E2E_APP_BASE_URL="${E2E_APP_BASE_URL:-http://$E2E_PUBLIC_HOST:$E2E_FRONTEND_PORT}"
export E2E_KOLLEKT_PUBLIC_API_URL="${E2E_KOLLEKT_PUBLIC_API_URL:-http://$E2E_PUBLIC_HOST:$E2E_KOLLEKT_API_PORT/}"
export E2E_KOLLEKT_USERNAME="${E2E_KOLLEKT_USERNAME:-admin}"
export E2E_KOLLEKT_PASSWORD="${E2E_KOLLEKT_PASSWORD:-admin}"

[[ "$E2E_PROJECT" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || { echo 'Invalid E2E_PROJECT' >&2; exit 1; }
E2E_STATE="${XDG_CACHE_HOME:-$HOME/.cache}/esa-dono-e2e/$E2E_PROJECT"
mkdir -p "$E2E_STATE"
chmod 700 "$E2E_STATE"
if [[ -z "${E2E_EXISTING_OVERLAY:-}" && -f "$E2E_STATE/existing-overlay" ]]; then
  E2E_EXISTING_OVERLAY="$(<"$E2E_STATE/existing-overlay")"
  echo "Resuming $E2E_PROJECT with its recorded overlay: $E2E_EXISTING_OVERLAY" >&2
fi

export E2E_WITH_KOLLEKT="${E2E_WITH_KOLLEKT:-0}"
if [[ -f "$E2E_STATE/with-kollekt" ]]; then export E2E_WITH_KOLLEKT=1; fi
E2E_COMPOSE=("$E2E_ENGINE" compose --env-file /dev/null -p "$E2E_PROJECT" -f "$E2E_ROOT/docker-compose.e2e.yml")
if [[ "$E2E_WITH_KOLLEKT" == 1 ]]; then
  E2E_COMPOSE+=(-f "$E2E_ROOT/docker-compose.e2e.kollekt.yml")
fi
if [[ -z "${E2E_EXISTING_OVERLAY:-}" ]]; then
  E2E_COMPOSE+=(-f "$E2E_ROOT/docker-compose.e2e.overlay.yml")
fi

# Docker Compose needs an API socket even though ordinary rootless Podman does
# not. Use a dedicated service, never restart the machine's existing daemon.
e2e_prepare_engine() {
  command -v "$E2E_ENGINE" >/dev/null
  command -v curl >/dev/null
  if [[ "$E2E_ENGINE" == podman ]]; then
    local socket="$E2E_STATE/podman.sock"
    export DOCKER_HOST="unix://$socket"
    if ! curl --silent --fail --unix-socket "$socket" http://localhost/_ping >/dev/null 2>&1; then
      if [[ -S "$socket" ]]; then rm -f "$socket"; fi
      nohup podman system service --time=0 "$DOCKER_HOST" >"$E2E_STATE/podman-api.log" 2>&1 &
      echo "$!" > "$E2E_STATE/podman-api.pid"
      local ready=false
      for _ in {1..30}; do
        if curl --silent --fail --unix-socket "$socket" http://localhost/_ping >/dev/null 2>&1; then
          ready=true; break
        fi
        sleep 0.2
      done
      [[ "$ready" == true ]] || { echo 'Podman API did not start' >&2; return 1; }
    fi
  elif [[ "$E2E_ENGINE" != docker ]]; then
    echo 'E2E_ENGINE must be podman or docker' >&2; return 1
  fi
}

e2e_overlay_container() {
  if [[ -n "${E2E_EXISTING_OVERLAY:-}" ]]; then
    printf '%s\n' "$E2E_EXISTING_OVERLAY"
  else
    "${E2E_COMPOSE[@]}" ps -q overlay
  fi
}

e2e_driver() {
  e2e_node_script e2e-overlay.ts "$@"
}

e2e_node_script() {
  local script="$1" container result=0
  shift
  container="$(e2e_overlay_container)"
  [[ -n "$container" ]] || { echo 'No overlay container; run start-e2e.sh first' >&2; return 1; }
  "$E2E_ENGINE" cp "$E2E_ROOT/scripts/$script" "$container:/tmp/esa-$script" || return 1
  "$E2E_ENGINE" exec \
    -e "E2E_PROJECT=$E2E_PROJECT" \
    -e "E2E_ADMIN_KEY=$E2E_ADMIN_KEY" \
    -e "E2E_RABBITMQ_USER=$E2E_RABBITMQ_USER" \
    -e "E2E_RABBITMQ_PASSWORD=$E2E_RABBITMQ_PASSWORD" \
    -e "E2E_WITH_KOLLEKT=$E2E_WITH_KOLLEKT" \
    -e "E2E_KOLLEKT_USERNAME=$E2E_KOLLEKT_USERNAME" \
    -e "E2E_KOLLEKT_PASSWORD=$E2E_KOLLEKT_PASSWORD" \
    "$container" node --experimental-strip-types "/tmp/esa-$script" "$@" || result=$?
  "$E2E_ENGINE" exec "$container" rm -f "/tmp/esa-$script" || true
  return "$result"
}

# Copy the backup through the container API so restoration also works when
# NodeCG is stopped or restarting after a bad configuration. Do not touch DBs.
e2e_restore_config() {
  local container="$1" temporary running
  if ! "$E2E_ENGINE" inspect "$container" >/dev/null 2>&1; then
    echo "Overlay no longer exists: $container; continuing test-stack cleanup" >&2
    return 0
  fi
  temporary="$(mktemp -d "$E2E_STATE/restore.XXXXXX")"
  if ! "$E2E_ENGINE" cp "$container:/opt/nodecg/db/$E2E_PROJECT-overlay-config-backup.json" "$temporary/config.json" >/dev/null 2>&1; then
    rm -rf "$temporary"
    return 0
  fi
  running="$("$E2E_ENGINE" inspect "$container" --format '{{.State.Running}}')"
  # Docker cp may assign root ownership. Allow startup, then restore node's
  # ownership and restrict the file again before the final restart.
  chmod 644 "$temporary/config.json"
  "$E2E_ENGINE" cp "$temporary/config.json" "$container:/opt/nodecg/cfg/esa-layouts-v2.json" || { rm -rf "$temporary"; return 1; }
  rm -rf "$temporary"
  if [[ "$running" != true ]]; then "$E2E_ENGINE" start "$container" >/dev/null || return 1; fi
  "$E2E_ENGINE" exec --user 0 "$container" chown node:node /opt/nodecg/cfg/esa-layouts-v2.json || return 1
  "$E2E_ENGINE" exec --user 0 "$container" chmod 600 /opt/nodecg/cfg/esa-layouts-v2.json || return 1
  if [[ "$running" == true ]]; then
    "$E2E_ENGINE" restart "$container" >/dev/null || return 1
    e2e_wait_overlay || return 1
  fi
  "$E2E_ENGINE" exec "$container" rm -f \
    "/opt/nodecg/db/$E2E_PROJECT-overlay-config-backup.json" \
    "/opt/nodecg/db/$E2E_PROJECT-overlay-test.json" || return 1
  if [[ "$running" != true ]]; then "$E2E_ENGINE" stop "$container" >/dev/null || return 1; fi
  echo "Restored $container configuration; schedule and persistent volumes retained."
}

e2e_wait_overlay() {
  local container
  container="$(e2e_overlay_container)"
  for _ in {1..60}; do
    if "$E2E_ENGINE" exec "$container" node -e \
      "require('http').get('http://127.0.0.1:9090/dashboard/',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  echo 'Overlay dashboard did not become healthy' >&2
  "$E2E_ENGINE" logs --tail 30 "$container" >&2
  return 1
}
