#!/usr/bin/env bash
# Run the full incentive coverage matrix against the running local E2E stack.
# Optional --browser also captures real UI evidence, even if API checks fail.
# Uses admin simulated settled intake, never Stripe Checkout or a database reset.
# Exit 1 means at least one unsupported/failing/blocked path; see the report at
# /bundles/esa-layouts-v2/shared/test-reports/latest.html on the overlay host.
# Reward fulfillment is tested in Kollekt; overlay scope is incentive progress.
set -euo pipefail
browser=false
if [[ $# -eq 1 && "$1" == --browser ]]; then browser=true;
elif [[ $# -ne 0 ]]; then echo 'Usage: tests/e2e-harness/scripts/test-incentives.sh [--browser]' >&2; exit 1; fi
# shellcheck source=e2e-common.sh
source "$(dirname "${BASH_SOURCE[0]}")/e2e-common.sh"
[[ "$E2E_WITH_KOLLEKT" == 1 ]] || { echo 'Start the stack with --with-kollekt first' >&2; exit 1; }
[[ "$E2E_PROJECT" == esa-e2e-* && -z "${E2E_EXISTING_OVERLAY:-}" ]] || { echo 'Requires an explicit dedicated esa-e2e-* project with a fresh overlay' >&2; exit 1; }
e2e_prepare_engine
backend="$("${E2E_COMPOSE[@]}" ps -q dono-backend)"
[[ -n "$backend" ]] || { echo 'E2E backend is not running' >&2; exit 1; }
label="$("$E2E_ENGINE" inspect "$backend" --format '{{index .Config.Labels "com.docker.compose.project"}}')"
[[ "$label" == "$E2E_PROJECT" ]] || { echo 'Wrong backend project; refusing synthetic payment injection' >&2; exit 1; }
"$E2E_ENGINE" exec "$backend" node -e '
  if (process.env.STRIPE_SECRET_KEY || process.env.STRIPE_WEBHOOK_SECRET || process.env.SMTP_HOST || process.env.GOOGLE_CLIENT_ID || process.env.DISCORD_CLIENT_ID || process.env.TWITCH_CLIENT_ID) {
    console.error("Stripe and SMTP must be disabled for this matrix"); process.exit(1);
  }
  if (process.env.DATABASE_URL !== "file:/data/dono.db") process.exit(1);
'
overlay="$(e2e_overlay_container)"
label="$("$E2E_ENGINE" inspect "$overlay" --format '{{index .Config.Labels "com.docker.compose.project"}}')"
[[ "$label" == "$E2E_PROJECT" ]] || { echo 'Wrong overlay project; refusing fixtures' >&2; exit 1; }
e2e_wait_overlay
status=0
e2e_node_script e2e-incentives.ts || status=$?
if [[ "$browser" == true ]]; then
  "$E2E_ROOT/scripts/test-incentive-browser.sh" || status=1
fi
exit "$status"
