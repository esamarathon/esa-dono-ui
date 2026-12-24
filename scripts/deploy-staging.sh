#!/usr/bin/env bash
# deploy-staging.sh — keep the staging host's ops-file copies in sync with this
# checkout, as one set.
#
# The staging deploy dir (e.g. /home/ubuntu/projects/esa-dono-ui on oci-public)
# is not a git checkout: the host-side ops files (demo reset chain, simulator
# chain, seed helper, systemd units) are copies, and copies go stale one file
# at a time — a reset script deployed without its seed helper, a unit edited
# but never reinstalled. The manifest scripts/staging-files.sha256 is the bill
# of lading for that set; this script syncs the whole set or reports how the
# host lags it.
#
# Usage:
#   ./scripts/deploy-staging.sh [--check] [HOST]
#
#   (default)   sync every manifest file that differs on (or is missing from)
#               the host; each replace is backed up and checksum-verified
#   --check     report drift only; exit 1 if any file differs or is missing
#   HOST        ssh target (default $STAGING_HOST, then oci-public)
#
# Remote paths (override via env):
#   STAGING_DIR         deploy dir on the host
#                       (default /home/ubuntu/projects/esa-dono-ui)
#   STAGING_BACKUP_DIR  backup dir on the host
#                       (default /home/ubuntu/.cache/pi-backups/esa-dono-ui)
#
# After syncing files under scripts/systemd/, reinstall the units on the host
# (needs sudo there):
#   ssh <HOST> 'sudo <deploy-dir>/scripts/systemd/install-systemd-timers.sh'
#
# Regenerate the manifest after editing any file it lists:
#   sha256sum $(awk '{print $2}' scripts/staging-files.sha256) > scripts/staging-files.sha256
# CI refuses a manifest that disagrees with the files
# (server/test/scripts/staging-manifest.test.ts), and this script refuses to
# sync one.
set -euo pipefail

cd "$(dirname "$0")/.."

MANIFEST=scripts/staging-files.sha256
MODE=sync
HOST=${STAGING_HOST:-oci-public}
REMOTE_DIR=${STAGING_DIR:-/home/ubuntu/projects/esa-dono-ui}
BACKUP_DIR=${STAGING_BACKUP_DIR:-/home/ubuntu/.cache/pi-backups/esa-dono-ui}

usage() {
  echo "Usage: $0 [--check] [HOST]"
  echo "  (default)  sync the manifest's ops files to the staging host"
  echo "  --check    report drift only; exit 1 on any difference"
  echo "  HOST       ssh target (default \$STAGING_HOST, then oci-public)"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --check) MODE=check ;;
    -h|--help) usage; exit 0 ;;
    -*) echo "unknown option: $1" >&2; usage >&2; exit 2 ;;
    *) HOST=$1 ;;
  esac
  shift
done

# --- The manifest is the bill of lading ------------------------------------
# A manifest that disagrees with this checkout would describe a set nobody
# has; refuse before touching the host.
mismatch=""
total=0
while read -r want path; do
  [ -n "$want" ] || continue
  total=$((total + 1))
  got=$(sha256sum "$path" 2>/dev/null | cut -d' ' -f1) || got=""
  if [ "$got" != "$want" ]; then
    mismatch="$mismatch $path"
  fi
done < "$MANIFEST"
if [ -n "$mismatch" ]; then
  echo "REFUSING: this checkout does not match $MANIFEST:$mismatch" >&2
  echo "Regenerate the manifest after editing any file it lists:" >&2
  echo "  sha256sum \$(awk '{print \$2}' $MANIFEST) > $MANIFEST" >&2
  exit 1
fi

# --- Remote drift report ---------------------------------------------------
# One ssh call: 'sha256sum -c' over the manifest from the host's deploy dir
# prints one "path: OK" / "path: FAILED ..." line per file. Missing files come
# out as "path: FAILED open or read" (plus a stderr note we drop).
#
# check_remote sets REPORT and never guesses: it wants exactly one result per
# manifest entry. Where an incomplete report would be read as good news — the
# --check verdict and the post-sync verify — it is strict and fails. Only the
# pre-sync inventory is lenient, so a first deploy can create a deploy dir that
# does not exist yet; if the host is truly unreachable, the sync below fails
# loudly at its first copy anyway.
REPORT=""
check_remote() {
  REPORT=$(ssh "$HOST" "cd '$REMOTE_DIR' && sha256sum -c" < "$MANIFEST" 2>/dev/null) || true
  local lines
  lines=$(printf '%s\n' "$REPORT" | grep -c -e ': OK$' -e ': FAILED') || true
  if [ "${lines:-0}" -eq "$total" ]; then
    return 0
  fi
  if [ "$1" = strict ]; then
    echo "FAIL: got ${lines:-0} of $total check results from $HOST:$REMOTE_DIR" >&2
    echo "FAIL: unreachable host or an undeployed dir; nothing was reported up to date" >&2
    return 1
  fi
  echo "WARN: got ${lines:-0} of $total check results from $HOST:$REMOTE_DIR (undeployed dir or unreachable host)" >&2
  echo "WARN: treating every unreported file as needing a sync" >&2
}

if [ "$MODE" = check ]; then
  check_remote strict || exit 1
else
  check_remote lenient
fi

drifted=""
ok=0
while read -r want path; do
  [ -n "$want" ] || continue
  status=unreported
  while IFS= read -r line; do
    case "$line" in
      "$path: OK") status=ok ;;
      "$path: FAILED"*) status=failed ;;
    esac
  done <<< "$REPORT"
  case "$status" in
    ok) ok=$((ok + 1)) ;;
    *) drifted="$drifted $path" ;;
  esac
done < "$MANIFEST"

echo "==> $HOST: $ok up to date,$(echo "$drifted" | wc -w) drifted or missing"

if [ "$MODE" = check ]; then
  for path in $drifted; do
    echo "STALE: $path"
  done
  if [ -n "$drifted" ]; then
    echo "Sync with: $0 $HOST" >&2
    exit 1
  fi
  exit 0
fi

# --- Sync ------------------------------------------------------------------
TS=$(date -u +%Y%m%dT%H%M%SZ)
units_changed=""
for path in $drifted; do
  case "$path" in
    *.sh) mode=755 ;;
    *) mode=644 ;;
  esac
  echo "==> Syncing $path"
  # Keep the previous copy on the host (outside any volume), like every other
  # deploy-dir edit: $BACKUP_DIR/<name>.<UTC timestamp>.
  ssh "$HOST" "mkdir -p '$BACKUP_DIR' && { [ ! -e '$REMOTE_DIR/$path' ] || cp -p '$REMOTE_DIR/$path' '$BACKUP_DIR/$(basename "$path").$TS'; }"
  TMP=/tmp/deploy-staging.$$.tmp
  scp -q "$path" "$HOST:$TMP"
  # Verify the copy before it becomes the live file: checksum-match (the scp
  # round trip must be byte-identical), syntax-check shell, then an atomic
  # rename into place. Local values ($TMP, $path, $mode, the expected hash) are
  # interpolated here; only `got` is computed on the host.
  want=$(sha256sum "$path" | cut -d' ' -f1)
  ssh "$HOST" "set -e
    got=\$(sha256sum '$TMP' | cut -d' ' -f1)
    [ \"\$got\" = '$want' ] || { echo 'checksum mismatch on the copied file' >&2; exit 1; }
    case '$path' in *.sh) bash -n '$TMP' ;; esac
    install -D -m $mode '$TMP' '$REMOTE_DIR/$path.new'
    mv -f '$REMOTE_DIR/$path.new' '$REMOTE_DIR/$path'
    rm -f '$TMP'"
  case "$path" in
    scripts/systemd/*.service|scripts/systemd/*.timer) units_changed="$units_changed $path" ;;
  esac
done

# --- Verify ----------------------------------------------------------------
check_remote strict || exit 1
if printf '%s\n' "$REPORT" | grep -q "FAILED"; then
  echo "FAIL: $HOST still differs after the sync:" >&2
  printf '%s\n' "$REPORT" | grep "FAILED" >&2
  exit 1
fi
echo "==> $HOST: all $total ops files match this checkout"

if [ -n "$units_changed" ]; then
  echo
  echo "Unit files changed; reinstall them on the host (needs sudo):"
  echo "  ssh $HOST 'sudo $REMOTE_DIR/scripts/systemd/install-systemd-timers.sh'"
fi
