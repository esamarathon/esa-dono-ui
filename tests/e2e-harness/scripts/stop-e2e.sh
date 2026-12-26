#!/usr/bin/env bash
# Stop this test project only. --volumes deletes its test data; never deletes
# the reused overlay's schedule/assets/volumes or stops that overlay instance.
set -euo pipefail
remove_volumes=false
if [[ "${1:-}" == --volumes && $# -eq 1 ]]; then
  remove_volumes=true
elif [[ $# -ne 0 ]]; then
  echo 'Usage: tests/e2e-harness/scripts/stop-e2e.sh [--volumes]' >&2; exit 1
fi
# shellcheck source=e2e-common.sh
source "$(dirname "${BASH_SOURCE[0]}")/e2e-common.sh"
e2e_prepare_engine
container="$(e2e_overlay_container)"
if [[ -n "$container" ]]; then e2e_restore_config "$container"; fi
if [[ -n "${E2E_EXISTING_OVERLAY:-}" ]] && "$E2E_ENGINE" inspect "$E2E_EXISTING_OVERLAY" >/dev/null 2>&1; then
  network="${E2E_PROJECT}_default"
  networks="$("$E2E_ENGINE" inspect "$E2E_EXISTING_OVERLAY" --format '{{json .NetworkSettings.Networks}}')"
  if [[ "$networks" == *"\"$network\""* ]]; then
    "$E2E_ENGINE" network disconnect "$network" "$E2E_EXISTING_OVERLAY"
  fi
fi
args=(down)
if [[ "$remove_volumes" == true ]]; then args+=(-v); fi
"${E2E_COMPOSE[@]}" "${args[@]}"
rm -f "$E2E_STATE/existing-overlay" "$E2E_STATE/with-kollekt"
if [[ "$E2E_ENGINE" == podman && -f "$E2E_STATE/podman-api.pid" ]]; then
  pid="$(<"$E2E_STATE/podman-api.pid")"
  # Verify the PID still owns our socket before stopping this dedicated service.
  if [[ -r "/proc/$pid/cmdline" ]]; then
    command_line="$(tr '\0' ' ' < "/proc/$pid/cmdline")"
    if [[ "$command_line" == *"podman system service"* && "$command_line" == *"$E2E_STATE/podman.sock"* ]]; then
      kill "$pid"
    fi
  fi
  rm -f "$E2E_STATE/podman-api.pid" "$E2E_STATE/podman.sock"
fi
