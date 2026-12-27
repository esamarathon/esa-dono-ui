import { afterEach, beforeEach, expect, it } from 'vitest';
import { execFile, spawnSync } from 'node:child_process';
import { chmod, copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

const script = new URL('../../../staging/reconcile.py', import.meta.url);
// The slim test image has no Python; CI runners and the staging host do.
const hasPython = spawnSync('python3', ['--version']).status === 0;

let root: string;
let server: http.Server;
/** The Destinations the fake API holds, and the writes it got. */
let destinations: Record<string, unknown>[];
let writes: string[];

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'reconcile-'));
  destinations = [];
  writes = [];
  server = http.createServer(async (req, res) => {
    let sent = '';
    for await (const chunk of req) sent += chunk;
    if (req.method === 'POST') {
      const created = JSON.parse(sent);
      // The API never shows the AMQP password (#127).
      created.amqp_url = created.amqp_url.replace(':p@', ':****@');
      destinations.push({ id: `d${destinations.length}`, ...created });
    }
    if (req.method !== 'GET') writes.push(`${req.method} ${req.url?.split('/api')[1]}`);
    const body = req.url?.endsWith('/channels')
      ? [{ id: 'ch1', slug: 'main-marathon', is_active: true, event_id: 'ev1' }]
      : req.url?.endsWith('/admin/events')
        ? [{ id: 'ev1', slug: 'winter' }]
        : req.method === 'GET'
          ? destinations
          : {};
    res.setHeader('Content-Type', 'application/json').end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  await copyFile(script, path.join(root, 'reconcile.py'));
  await writeFile(
    path.join(root, 'credentials.json'),
    JSON.stringify({ rabbit_user: 'u', rabbit_password: 'p', rabbit_vhost: 'v', db_password: 'd' }),
  );
  // The script appends ":3001/api" to this address; the slash turns that into a path.
  const inspect = [
    {
      Config: { Env: ['ADMIN_API_KEY=k'] },
      NetworkSettings: {
        Networks: {
          'esa-dono-ui_app': { IPAddress: `127.0.0.1:${(server.address() as AddressInfo).port}/` },
        },
      },
    },
  ];
  await writeFile(path.join(root, 'inspect.json'), JSON.stringify(inspect));
  await writeFile(
    path.join(root, 'docker'),
    `#!/bin/sh\nif [ "$1" = inspect ]; then cat "${root}/inspect.json"; exit; fi\n[ -e "${root}/ps-fails" ] && exit 1\necho overlay-id\n`,
  );
  await chmod(path.join(root, 'docker'), 0o755);
  await writeFile(
    path.join(root, 'deploy.py'),
    `import pathlib, sys\nroot = pathlib.Path(__file__).parent\nwith open(root / 'restarts', 'a') as log: log.write('x')\nsys.exit((root / 'restart-fails').exists())\n`,
  );
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(root, { recursive: true, force: true });
});

const run = () =>
  new Promise<{ code: number; stdout: string }>((resolve) => {
    execFile(
      'python3',
      [path.join(root, 'reconcile.py')],
      { env: { ...process.env, PATH: `${root}:${process.env.PATH}` } },
      (error, stdout) => resolve({ code: error ? 1 : 0, stdout }),
    );
  });
const restarts = async () =>
  (await readFile(path.join(root, 'restarts'), 'utf8').catch(() => '')).length;

it.skipIf(!hasPython).each(['restart-fails', 'ps-fails'])(
  'fails the run and restarts the overlay on the next one after %s',
  async (failure) => {
    await writeFile(path.join(root, failure), '');
    const failed = await run();
    expect(failed.code).toBe(1);
    expect(failed.stdout).not.toContain('PASS');
    const before = await restarts();

    await rm(path.join(root, failure));
    const retried = await run();
    expect(retried.code).toBe(0);
    expect(await restarts()).toBe(before + 1);

    // Applied: an unchanged configuration never restarts the overlay again.
    expect((await run()).code).toBe(0);
    expect(await restarts()).toBe(before + 1);
  },
);

it.skipIf(!hasPython)(
  'writes a Destination only when it differs, password mask aside',
  async () => {
    expect((await run()).code).toBe(0);
    expect(writes).toEqual(['POST /admin/destinations', 'POST /admin/destinations']);
    expect(destinations).toMatchObject([
      { payload_format: 'TILTIFY', is_active: true },
      { payload_format: 'NATIVE', is_active: false },
    ]);

    writes = [];
    expect((await run()).code).toBe(0);
    expect(writes).toEqual([]);

    destinations[0]!.is_active = false;
    expect((await run()).code).toBe(0);
    expect(writes).toEqual(['PUT /admin/destinations/d0']);
  },
);
