#!/usr/bin/env bash
# Usage: tests/e2e-harness/scripts/start-e2e.sh [--reuse-overlay CONTAINER] [--with-kollekt] [--no-build]
# First start: fresh overlay :19090, donation UI :18080, broker UI :15673.
# Subsequent starts resume this project's recorded overlay/Kollekt selection.
# E2E_ENGINE=docker selects Docker instead of the default rootless Podman.
# Remote access: E2E_BIND=0.0.0.0 E2E_PUBLIC_HOST=<reachable host> tests/e2e-harness/scripts/start-e2e.sh
set -euo pipefail
build=true
while [[ $# -gt 0 ]]; do
  case "$1" in
    --reuse-overlay)
      [[ $# -ge 2 ]] || { echo '--reuse-overlay needs a container name' >&2; exit 1; }
      export E2E_EXISTING_OVERLAY="$2"; shift 2 ;;
    --with-kollekt) export E2E_WITH_KOLLEKT=1; shift ;;
    --no-build) build=false; shift ;;
    *) echo "Unknown argument: $1" >&2; exit 1 ;;
  esac
done
# shellcheck source=e2e-common.sh
source "$(dirname "${BASH_SOURCE[0]}")/e2e-common.sh"
e2e_prepare_engine
if [[ "$E2E_WITH_KOLLEKT" == 1 ]]; then touch "$E2E_STATE/with-kollekt"; fi

if [[ -n "${E2E_EXISTING_OVERLAY:-}" ]]; then
  "$E2E_ENGINE" inspect "$E2E_EXISTING_OVERLAY" >/dev/null
fi
pull_services=(rabbitmq)
if [[ "$E2E_WITH_KOLLEKT" == 1 ]]; then pull_services+=(kollekt-db); fi
"${E2E_COMPOSE[@]}" pull --policy missing "${pull_services[@]}"
if [[ "$build" == true ]]; then
  "${E2E_COMPOSE[@]}" build
fi
"${E2E_COMPOSE[@]}" up -d --no-build --pull never

rollback_overlay() {
  local result=$?
  trap - ERR
  if [[ -n "${E2E_EXISTING_OVERLAY:-}" ]]; then
    echo 'Setup failed; restoring the existing overlay configuration' >&2
    e2e_restore_config "$E2E_EXISTING_OVERLAY" || echo 'Automatic restoration failed; backup retained in the overlay data volume' >&2
    "$E2E_ENGINE" network disconnect "${E2E_PROJECT}_default" "$E2E_EXISTING_OVERLAY" >/dev/null 2>&1 || true
    rm -f "$E2E_STATE/existing-overlay"
  fi
  echo 'Test services are retained for diagnosis; stop-e2e.sh cleans them up.' >&2
  exit "$result"
}
trap rollback_overlay ERR

if [[ -n "${E2E_EXISTING_OVERLAY:-}" ]]; then
  if [[ "$E2E_ENGINE" == podman ]]; then
    mode="$(podman inspect "$E2E_EXISTING_OVERLAY" --format '{{.HostConfig.NetworkMode}}')"
    case "$mode" in
      pasta*|slirp4netns*) "$E2E_ROOT/scripts/bridge-overlay.sh" "$E2E_EXISTING_OVERLAY" ;;
    esac
  fi
  network="${E2E_PROJECT}_default"
  networks="$("$E2E_ENGINE" inspect "$E2E_EXISTING_OVERLAY" --format '{{json .NetworkSettings.Networks}}')"
  if [[ "$networks" != *"\"$network\""* ]]; then
    "$E2E_ENGINE" network connect "$network" "$E2E_EXISTING_OVERLAY"
  fi
  printf '%s\n' "$E2E_EXISTING_OVERLAY" > "$E2E_STATE/existing-overlay"
fi

curl --retry 45 --retry-all-errors --retry-delay 1 --max-time 5 --fail --silent \
  "http://127.0.0.1:$E2E_FRONTEND_PORT/api/health" >/dev/null
e2e_wait_overlay
e2e_driver configure
"$E2E_ENGINE" restart "$(e2e_overlay_container)" >/dev/null
e2e_wait_overlay
trap - ERR

echo "Donation UI: $E2E_APP_BASE_URL (test admin key: E2E_ADMIN_KEY)"
echo "RabbitMQ management: http://$E2E_PUBLIC_HOST:$E2E_RABBITMQ_MANAGEMENT_PORT"
if [[ -n "${E2E_EXISTING_OVERLAY:-}" ]]; then
  echo "Configured existing overlay: $E2E_EXISTING_OVERLAY (published ports unchanged)"
else
  echo "Overlay: http://$E2E_PUBLIC_HOST:$E2E_OVERLAY_PORT/dashboard/"
fi
if [[ "$E2E_WITH_KOLLEKT" == 1 ]]; then
  echo "Kollekt web: http://$E2E_PUBLIC_HOST:$E2E_KOLLEKT_WEB_PORT (test login: admin/admin)"
  echo "Kollekt API: $E2E_KOLLEKT_PUBLIC_API_URL"
fi
echo 'Run tests/e2e-harness/scripts/test-e2e.sh to send and verify a synthetic donation.'
