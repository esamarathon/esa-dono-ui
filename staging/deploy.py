#!/usr/bin/env python3
"""Supply private runtime values without printing rendered Compose secrets."""
import json
import os
from pathlib import Path
import subprocess
import sys
from urllib.parse import quote

root = Path(__file__).resolve().parent
credentials = json.loads((root / 'credentials.json').read_text())
env = dict(os.environ)
env['DB_PASSWORD'] = credentials['db_password']
env['CONFIG_GID'] = str(os.getgid())
env['AMQP_URL'] = (
    'amqp://' + quote(credentials['rabbit_user'], safe='') + ':'
    + quote(credentials['rabbit_password'], safe='')
    + '@rabbitmq:5672/' + quote(credentials['rabbit_vhost'], safe='')
    + '?heartbeat=30'
)
command = ['docker', 'compose', '-f', str(root / 'compose.yml')]
arguments = sys.argv[1:] or ['up', '-d', '--wait']
# Render only for validation. Printing config would expose credentials.
if arguments == ['config']:
    arguments = ['config', '--quiet']
raise SystemExit(subprocess.run(command + arguments, cwd=root, env=env).returncode)
