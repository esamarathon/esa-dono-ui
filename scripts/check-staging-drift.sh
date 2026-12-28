#!/usr/bin/env bash
# check-staging-drift.sh — warn when this host's ops-file copies lag the
# release that is running, then get out of the way.
#
# Warn-ONLY: this must never block the demo reset. demo-reset.service runs it
# as an ExecStartPre with the systemd `-` failure-ignore prefix, and the script
# itself exits 0 on every outcome.
#
# Where the expected checksums come from: the manifest baked into the running
# backend image ($MANIFEST_IN_IMAGE), not from any file on this host. A
# host-side manifest would be exactly as stale as the files it checks; the
# image is the only copy whose version tracks the deployed release. So this
# answers one question — "does the tooling on this host match the release that
# is running?" — and names the files where it does not.
#
# Sync the set from the repo with scripts/deploy-staging.sh.
#
# Usage: ./scripts/check-staging-drift.sh   (or via demo-reset.service)
#
# The manifest read detaches stdin (`< /dev/null`): 'docker compose exec'
# attaches the caller's stdin, which silently swallows the rest of a piped
# script that invokes this one.
set -euo pipefail

cd "$(dirname "$0")/.."

COMPOSE="docker compose"
# Keep in sync with the COPY target in Dockerfile.backend's runtime stage.
MANIFEST_IN_IMAGE=/app/scripts/staging-files.sha256

BACKEND_CID=$($COMPOSE ps -q dono-backend 2>/dev/null || true)
if [ -z "$BACKEND_CID" ]; then
  echo "staging-drift: backend container not running; check skipped"
  exit 0
fi

if ! MANIFEST=$($COMPOSE exec -T dono-backend cat "$MANIFEST_IN_IMAGE" < /dev/null 2>/dev/null); then
  echo "staging-drift: the running image carries no manifest (built before scripts/staging-files.sha256 existed); check skipped"
  exit 0
fi

total=0
stale=0
while read -r want path; do
  [ -n "$want$path" ] || continue
  total=$((total + 1))
  # A malformed entry must say so, not garble into a wrong-file warning.
  if [[ ! "$want" =~ ^[0-9a-f]{64}$ || -z "$path" ]]; then
    echo "staging-drift: WARN malformed manifest entry '$want $path'; cannot check it"
    stale=$((stale + 1))
    continue
  fi
  if [ ! -f "$path" ]; then
    echo "staging-drift: WARN $path is MISSING on this host (release expects ${want:0:12})"
    stale=$((stale + 1))
  else
    got=$(sha256sum "$path" | cut -d' ' -f1)
    if [ "$got" != "$want" ]; then
      echo "staging-drift: WARN $path is STALE on this host (release expects ${want:0:12}, host has ${got:0:12})"
      stale=$((stale + 1))
    fi
  fi
done <<< "$MANIFEST"

if [ "$stale" -gt 0 ]; then
  echo "staging-drift: $stale of $total ops files lag the running release; sync from the repo with scripts/deploy-staging.sh"
else
  echo "staging-drift: all $total ops files match the running release"
fi
exit 0
