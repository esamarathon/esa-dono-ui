#!/usr/bin/env bash
# Requires start-e2e.sh. Each run creates one unique synthetic $25 donation.
# Does not stop the stack, charge money, or replace the overlay's schedule.
set -euo pipefail
[[ $# -eq 0 ]] || { echo 'Usage: tests/e2e-harness/scripts/test-e2e.sh' >&2; exit 1; }
# shellcheck source=e2e-common.sh
source "$(dirname "${BASH_SOURCE[0]}")/e2e-common.sh"
e2e_prepare_engine
base="http://127.0.0.1:$E2E_FRONTEND_PORT"
curl --fail --silent "$base/api/health" >/dev/null
curl --fail --silent "$base/donate" >/dev/null
code="$(curl --silent --output /dev/null --write-out '%{http_code}' "$base/api/admin/stats")"
[[ "$code" == 401 ]] || { echo "Expected 401 without admin key; got $code" >&2; exit 1; }
curl --fail --silent -H "Authorization: Bearer key_admin_$E2E_ADMIN_KEY" "$base/api/admin/stats" >/dev/null
echo 'PASS: nginx proxy, frontend routes and admin authentication'
if [[ "$E2E_WITH_KOLLEKT" == 1 ]]; then
  curl --retry 60 --retry-all-errors --retry-delay 1 --max-time 5 --fail --silent \
    "http://127.0.0.1:$E2E_KOLLEKT_API_PORT/openapi/v1.json" >/dev/null
  curl --fail --silent "http://127.0.0.1:$E2E_KOLLEKT_WEB_PORT/" >/dev/null
  echo 'PASS: Kollekt API and web UI serving'
fi
e2e_wait_overlay
e2e_driver test
