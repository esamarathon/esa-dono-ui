#!/usr/bin/env python3
"""Restore the optional consumers after donation-app resets; never reset data."""
import fcntl
import json
import os
from pathlib import Path
import subprocess
import tempfile
from urllib.parse import quote, unquote, urlsplit
from urllib.request import Request, urlopen

root = Path(__file__).resolve().parent
lock = (root / '.reconcile.lock').open('a')
try:
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    raise SystemExit(0)

credentials = json.loads((root / 'credentials.json').read_text())
backend = json.loads(subprocess.check_output(['docker', 'inspect', 'esa-dono-ui-dono-backend-1']))[0]
backend_env = dict(entry.split('=', 1) for entry in backend['Config']['Env'] if '=' in entry)
ip = backend['NetworkSettings']['Networks']['esa-dono-ui_app']['IPAddress']
base = 'http://' + ip + ':3001/api'

def api(path, body=None, method=None):
    headers = {'Content-Type': 'application/json'}
    if path.startswith('/admin/'):
        headers['Authorization'] = 'Bearer key_admin_' + backend_env['ADMIN_API_KEY']
    request = Request(base + path, headers=headers,
                      data=None if body is None else json.dumps(body).encode(),
                      method=method or ('GET' if body is None else 'POST'))
    with urlopen(request, timeout=20) as response:
        return json.load(response)


# Present from before a config write until the overlay runs with it. A restart that
# failed leaves it behind, so the next timer run tries again.
restart_pending = root / '.overlay-restart-pending'


def save_changed(path, data):
    if path.exists():
        os.chmod(path, 0o640)
        if json.loads(path.read_text()) == data:
            return
    with tempfile.NamedTemporaryFile(mode='w', dir=path.parent, delete=False) as temporary:
        os.fchmod(temporary.fileno(), 0o640)
        json.dump(data, temporary, indent=2)
        temporary.write('\n')
    restart_pending.touch()
    os.replace(temporary.name, path)


channels = api('/channels')
main = next(channel for channel in channels if channel['slug'] == 'main-marathon' and channel['is_active'])
event = next(event for event in api('/admin/events') if event['id'] == main['event_id'])
amqp_url = (
    'amqp://' + quote(credentials['rabbit_user'], safe='') + ':'
    + quote(credentials['rabbit_password'], safe='') + '@rabbitmq:5672/'
    + quote(credentials['rabbit_vhost'], safe='') + '?heartbeat=30'
)
def same_amqp_url(shown, wanted):
    # The API masks the AMQP password (esa-dono-ui #127), so compare everything
    # else. A password change in credentials.json is therefore not pushed; the
    # daily reset recreates the destinations with the current credentials.
    if not shown:
        return False
    a, b = urlsplit(shown), urlsplit(wanted)
    return ((a.scheme, unquote(a.username or ''), a.hostname, a.port, unquote(a.path), a.query)
            == (b.scheme, unquote(b.username or ''), b.hostname, b.port, unquote(b.path), b.query))


def differs(destination, destination_data):
    return any(not same_amqp_url(destination.get(key), value) if key == 'amqp_url'
               else destination.get(key) != value
               for key, value in destination_data.items())


def reconcile_destination(destination_data, label):
    destination = next((d for d in api('/admin/destinations')
                        if d['description'] == destination_data['description']), None)
    if destination is None:
        api('/admin/destinations', destination_data)
        print('Created the ' + label + ' destination.')
    elif differs(destination, destination_data):
        api('/admin/destinations/' + destination['id'], destination_data, 'PUT')
        print('Reconciled the ' + label + ' destination.')


# A separate vhost preserves the existing NATIVE publisher and its tap queue.
# Kollekt reads the TILTIFY destination.
reconcile_destination({
    'description': 'Staging: Kollekt + overlay (TILTIFY)',
    'destination_type': 'RABBITMQ', 'payload_format': 'TILTIFY',
    'amqp_url': amqp_url, 'amqp_exchange': 'tiltify', 'is_active': True,
}, 'staging-consumer TILTIFY')
# Kept ready for the native source (PR #18); the overlay reads the TILTIFY one above.
# Paused 2026-12-22: no `dono` exchange exists in the staging vhost, so an active
# Destination stalls its FIFO queue on 404 NOT-FOUND from every publish. Set it active
# again only once the exchange exists and something binds `esa-layouts`.
reconcile_destination({
    'description': 'Staging: overlay (NATIVE)',
    'destination_type': 'RABBITMQ', 'payload_format': 'NATIVE',
    'amqp_url': amqp_url, 'amqp_exchange': 'dono', 'amqp_routing_key': 'esa-layouts',
    'event_types': ['donation.created', 'donation.updated', 'donation.hidden', 'donation.unhidden'],
    'is_active': False,
}, 'staging-overlay NATIVE')

cfg = root / 'cfg'
cfg.mkdir(mode=0o750, exist_ok=True)
os.chmod(cfg, 0o750)
nodecg = {'host': '0.0.0.0', 'port': 9090,
          'baseURL': 'donate.codescales.xyz', 'login': {'enabled': False},
          'logging': {'console': {'enabled': True, 'level': 'info'}}}
layouts = {
    'stream2': False,
    'rabbitmq': {
        'enabled': True, 'url': 'amqp://rabbitmq:5672/' + quote(credentials['rabbit_vhost'], safe='') + '?heartbeat=30',
        'username': credentials['rabbit_user'], 'password': credentials['rabbit_password'],
        'event': 'esa-staging', 'queuePrepend': 'esa-staging-nodecg',
    },
    'fundraising': {'source': 'tiltify'},
    'tiltify': {
        # Pollers-only alias: requests leave from the pinned, rate-limit-exempt IP.
        'api': {'enabled': True, 'url': 'http://dono-backend-pollers:3001/api/tiltify/'},
        'teamCampaign': {'id': event['id'], 'slug': event['slug']},
        'campaigns': [{'id': main['id'], 'slug': main['slug'], 'thisStream': True}],
    },
}
save_changed(cfg / 'nodecg.json', nodecg)
save_changed(cfg / 'esa-layouts-v2.json', layouts)
if restart_pending.exists():
    # Channel UUIDs change on daily resets. Only restart this overlay; its named
    # DB/assets/logs volumes and the stored schedule remain intact.
    container = subprocess.run(['docker', 'compose', '-f', str(root / 'compose.yml'),
                                'ps', '-q', 'overlay'], capture_output=True, text=True,
                               env=dict(os.environ, DB_PASSWORD=credentials['db_password'],
                                        AMQP_URL=amqp_url, CONFIG_GID=str(os.getgid())))
    if container.returncode != 0:
        # Compose errors can quote rendered values, so only the code is printed.
        raise SystemExit(f'FAIL: docker compose ps exited {container.returncode}; overlay not reloaded.')
    # A stopped overlay reads the new configuration when it starts.
    if container.stdout.strip():
        subprocess.run(['python3', str(root / 'deploy.py'), 'restart', 'overlay'], check=True)
        print('Reloaded overlay campaign configuration; data volumes preserved.')
    restart_pending.unlink()
print('PASS: staging destination and overlay channel configuration reconciled; secrets hidden.')
