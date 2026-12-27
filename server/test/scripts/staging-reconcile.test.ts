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

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'reconcile-'));
  server = http.createServer((req, res) => {
    const body = req.url?.endsWith('/channels')
      ? [{ id: 'ch1', slug: 'main-marathon', is_active: true, event_id: 'ev1' }]
      : req.url?.endsWith('/admin/events')
        ? [{ id: 'ev1', slug: 'winter' }]
        : req.method === 'POST'
          ? {}
          : [];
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
