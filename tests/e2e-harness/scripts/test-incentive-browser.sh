#!/usr/bin/env bash
# Read-only browser evidence for the most recent test-incentives.sh run.
# Requires container access to MCR/npm on first use. A complete overlay poll
# carousel budget is derived from the live poll/target counts. Set
# E2E_BROWSER_TIMEOUT_MS to override it.
set -euo pipefail
scope="${E2E_BROWSER_SCOPE:-all}"
if [[ $# -eq 1 && "$1" == --prompter-only ]]; then scope=prompter;
elif [[ $# -eq 1 && "$1" == --prompter-navigation ]]; then scope=navigation;
elif [[ $# -ne 0 ]]; then echo 'Usage: tests/e2e-harness/scripts/test-incentive-browser.sh [--prompter-only|--prompter-navigation]' >&2; exit 1; fi
# shellcheck source=e2e-common.sh
source "$(dirname "${BASH_SOURCE[0]}")/e2e-common.sh"
e2e_prepare_engine
container="$(e2e_overlay_container)"
[[ -n "$container" ]] || { echo 'No running overlay' >&2; exit 1; }
mkdir -p "$E2E_STATE/incentive-browser"
output="$(mktemp -d "$E2E_STATE/incentive-browser/run.XXXXXX")"
"$E2E_ENGINE" cp "$container:/opt/nodecg/db/incentive-test-reports/latest.json" "$output/matrix.json"
# Public URLs must be reachable from the browser container; host networking
# preserves localhost semantics for a purely local test stack.
port="$("$E2E_ENGINE" port "$container" 9090/tcp)"
export E2E_OVERLAY_PUBLIC_URL="${E2E_OVERLAY_PUBLIC_URL:-http://$E2E_PUBLIC_HOST:${port##*:}}"
workspace="$(mktemp -d "$E2E_STATE/browser-work.XXXXXX")"
trap 'rm -rf "$workspace"' EXIT
cp "$E2E_ROOT/scripts/e2e-incentives-browser.ts" "$workspace/browser.ts"
printf '%s\n' '{"private":true,"type":"module"}' > "$workspace/package.json"
user_args=()
if [[ "$E2E_ENGINE" == docker ]]; then user_args=(--user "$(id -u):$(id -g)" -e HOME=/work/home); fi
timeout_args=()
if [[ -n "${E2E_BROWSER_TIMEOUT_MS:-}" ]]; then timeout_args=(-e "E2E_BROWSER_TIMEOUT_MS=$E2E_BROWSER_TIMEOUT_MS"); fi
status=0
"$E2E_ENGINE" run --rm --network host --shm-size=512m "${user_args[@]}" \
  -v "$workspace:/work:Z" -v "$output:/results:Z" -w /work \
  -e "E2E_PUBLIC_HOST=$E2E_PUBLIC_HOST" \
  -e "E2E_KOLLEKT_WEB_PORT=$E2E_KOLLEKT_WEB_PORT" \
  -e "E2E_KOLLEKT_PUBLIC_API_URL=$E2E_KOLLEKT_PUBLIC_API_URL" \
  -e "E2E_OVERLAY_PUBLIC_URL=$E2E_OVERLAY_PUBLIC_URL" \
  -e "E2E_BROWSER_SCOPE=$scope" \
  -e "E2E_PROMPTER_FILTER=${E2E_PROMPTER_FILTER:-}" \
  -e "E2E_KOLLEKT_USERNAME=$E2E_KOLLEKT_USERNAME" \
  -e "E2E_KOLLEKT_PASSWORD=$E2E_KOLLEKT_PASSWORD" \
  "${timeout_args[@]}" \
  mcr.microsoft.com/playwright:v1.58.2-noble \
  bash -c 'npm install --ignore-scripts --no-audit --no-fund playwright@1.58.2 >/dev/null && node --experimental-strip-types browser.ts' || status=$?
if [[ -f "$output/browser-results.json" ]]; then
  "$E2E_ENGINE" exec "$container" mkdir -p /opt/nodecg/bundles/esa-layouts-v2/shared/test-reports/browser
  "$E2E_ENGINE" cp "$output/." "$container:/opt/nodecg/bundles/esa-layouts-v2/shared/test-reports/browser"
  echo "Browser evidence: $E2E_OVERLAY_PUBLIC_URL/bundles/esa-layouts-v2/shared/test-reports/browser/index.html"
fi
exit "$status"
