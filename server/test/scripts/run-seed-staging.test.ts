import { expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const script = fileURLToPath(new URL('../../../scripts/run-seed-staging.sh', import.meta.url));

// #92: the staging seed must still produce the API-key banner, so its prisma
// seed run carries the opt-in (SEED_KEY_BANNER=true) and runs outside
// production (the container's NODE_ENV is production).
it('runs the seed with the SEED_KEY_BANNER opt-in outside production', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'run-seed-staging-'));
  const log = join(dir, 'docker-calls');
  try {
    await writeFile(log, '');
    await writeFile(join(dir, 'docker'), '#!/bin/sh\necho "$*" >> "$CALL_LOG"\n', { mode: 0o755 });
    await exec('bash', [script, 'test-container'], {
      env: {
        ...process.env,
        PATH: `${dir}${delimiter}${process.env.PATH}`,
        CALL_LOG: log,
      },
    });
    expect((await readFile(log, 'utf8')).trim().split('\n')).toEqual([
      'exec -e SEED_KEY_BANNER=true -e NODE_ENV=development -w /app/server test-container sh -c /app/node_modules/.bin/tsx prisma/seed.ts',
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
