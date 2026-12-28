#!/usr/bin/env bash
# One-time migration for a rootless Podman pasta/slirp4netns overlay. Keeps its
# environment, command, user, published ports, named volumes and cfg/.
# Optional IMAGE also upgrades a bridge-networked overlay to a rebuilt image.
# Refuses bind mounts/devices/privileged containers instead of dropping them.
# On failure, restarts the original container. No volumes are deleted.
set -euo pipefail
[[ $# -ge 1 && $# -le 2 ]] || { echo 'Usage: tests/e2e-harness/scripts/bridge-overlay.sh CONTAINER [IMAGE]' >&2; exit 1; }
image="${2:-}"
export E2E_EXISTING_OVERLAY="$1"
# shellcheck source=e2e-common.sh
source "$(dirname "${BASH_SOURCE[0]}")/e2e-common.sh"
[[ "$E2E_ENGINE" == podman ]] || { echo 'This migration is Podman-only' >&2; exit 1; }
command -v python3 >/dev/null
container="$E2E_EXISTING_OVERLAY"
mode="$(podman inspect "$container" --format '{{.HostConfig.NetworkMode}}')"
if [[ -z "$image" ]]; then
  case "$mode" in pasta*|slirp4netns*) ;; *) echo "Already uses $mode networking"; exit 0 ;; esac
else
  podman image inspect "$image" >/dev/null
fi
backup="${container}-before-e2e-bridge"
if podman container exists "$backup"; then echo "Backup container already exists: $backup" >&2; exit 1; fi
snapshot="$(mktemp -d "$E2E_STATE/bridge.XXXXXX")"
podman inspect "$container" > "$snapshot/inspect.json"
podman cp "$container:/opt/nodecg/cfg" "$snapshot/cfg"
# Generated browser reports are runtime evidence, not compiled bundle assets.
if podman cp "$container:/opt/nodecg/bundles/esa-layouts-v2/shared/test-reports" "$snapshot/reports" >/dev/null 2>&1; then
  echo 'Preserving generated test reports'
fi
python3 - "$snapshot/inspect.json" "$image" > "$snapshot/args" <<'PY'
import json, sys
c = json.load(open(sys.argv[1]))[0]
h = c['HostConfig']
if h.get('Privileged') or h.get('Devices'):
    raise SystemExit('Refusing to migrate a privileged/device-enabled container')
args = ['--network', 'podman', '--restart', h.get('RestartPolicy', {}).get('Name') or 'unless-stopped']
if c['Config'].get('User'):
    args += ['--user', c['Config']['User']]
for env in c['Config'].get('Env', []):
    args += ['--env', env]
for mount in c.get('Mounts', []):
    if mount['Type'] != 'volume':
        raise SystemExit('This migration supports named-volume containers only')
    args += ['--volume', mount['Name'] + ':' + mount['Destination'] + ('' if mount.get('RW', True) else ':ro')]
for target, bindings in (h.get('PortBindings') or {}).items():
    for b in bindings or []:
        host = b.get('HostIp') or '0.0.0.0'
        if ':' in host:
            host = '[' + host + ']'
        args += ['--publish', host + ':' + b['HostPort'] + ':' + target]
if c['Config'].get('Entrypoint'):
    args += ['--entrypoint', json.dumps(c['Config']['Entrypoint'])]
args += [sys.argv[2] or c['Image']]
args += c['Config'].get('Cmd') or []
for arg in args:
    sys.stdout.write(str(arg) + '\0')
PY
mapfile -d '' -t args < "$snapshot/args"
podman stop "$container" >/dev/null
podman rename "$container" "$backup"
rollback() {
  echo 'Bridge migration failed; restoring the original overlay' >&2
  podman rm -f "$container" >/dev/null 2>&1 || true
  podman rename "$backup" "$container"
  podman start "$container" >/dev/null
}
trap rollback ERR
podman create --name "$container" "${args[@]}" >/dev/null
podman cp "$snapshot/cfg/." "$container:/opt/nodecg/cfg"
if [[ -d "$snapshot/reports" ]]; then
  podman cp "$snapshot/reports" "$container:/opt/nodecg/bundles/esa-layouts-v2/shared/test-reports"
fi
podman start "$container" >/dev/null
e2e_wait_overlay
trap - ERR
# Named volumes are shared with the replacement; do not use rm -v.
podman rm "$backup" >/dev/null
rm -rf "$snapshot"
echo "Migrated $container to bridge networking; configuration and volumes preserved."
