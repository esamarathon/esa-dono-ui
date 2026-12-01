import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, expect, it } from 'vitest';

// #92: the seed writes the API-key banner only behind the opt-in guard. Run
// the real seed script against its own migrated temp database so the shared
// test database keeps no seed side effects (donors, active Event, flags).
const serverDir = fileURLToPath(new URL('../../', import.meta.url));
const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');

let dir: string;
let url: string;
let db: PrismaClient;

function runSeed(env: { SEED_KEY_BANNER?: string; NODE_ENV?: string }): string {
  return execFileSync(process.execPath, [tsxCli, 'prisma/seed.ts'], {
    cwd: serverDir,
    encoding: 'utf8',
    env: {
      ...process.env,
      DATABASE_URL: url,
      MODERATOR_API_KEY: 'raw-mod-key',
      ADMIN_API_KEY: 'raw-admin-key',
      // Set explicitly so a developer's root .env cannot flip the guard
      // (dotenv never overrides variables already in the environment).
      SEED_KEY_BANNER: '',
      NODE_ENV: 'test',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
    timeout: 60_000,
  });
}

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'seed-key-banner-'));
  url = `file:${path.join(dir, 'seed.db')}`;
  execFileSync(process.execPath, [tsxCli, 'scripts/database.ts', 'migrate'], {
    cwd: serverDir,
    env: { ...process.env, DATABASE_URL: url },
    stdio: ['ignore', 'ignore', 'inherit'],
    timeout: 60_000,
  });
  db = new PrismaClient({ datasourceUrl: url });
}, 120_000);

afterAll(async () => {
  await db.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const keyRows = () =>
  db.broadcast.findMany({
    where: {
      OR: [{ message: { contains: 'raw-admin-key' } }, { message: { contains: 'raw-mod-key' } }],
    },
  });

it('the seed without SEED_KEY_BANNER writes no Broadcast row with keys and logs why', async () => {
  const output = runSeed({});
  expect(output).toContain('SEED_KEY_BANNER');
  expect(await keyRows()).toEqual([]);
}, 60_000);

it('the seed with SEED_KEY_BANNER=true in production still writes no banner', async () => {
  runSeed({ SEED_KEY_BANNER: 'true', NODE_ENV: 'production' });
  expect(await keyRows()).toEqual([]);
}, 60_000);

it('the seed with SEED_KEY_BANNER=true outside production writes the banner with the raw keys', async () => {
  runSeed({ SEED_KEY_BANNER: 'true', NODE_ENV: 'development' });
  const rows = await keyRows();
  expect(rows).toHaveLength(1);
  const row = rows[0]!;
  // Raw keys: the /moderate and /admin login forms add the key_mod_/key_admin_
  // prefix themselves, so an already-prefixed banner value would double-prefix.
  expect(row.message).toContain('raw-mod-key');
  expect(row.message).toContain('raw-admin-key');
  expect(row.message).not.toContain('key_mod_raw-mod-key');
  expect(row.message).not.toContain('key_admin_raw-admin-key');
  expect(row).toMatchObject({ level: 'INFO', is_active: true });
}, 60_000);

it('a later seed without the opt-in neither creates nor updates a key banner', async () => {
  const before = await keyRows();
  runSeed({});
  expect(await keyRows()).toEqual(before);
}, 60_000);
