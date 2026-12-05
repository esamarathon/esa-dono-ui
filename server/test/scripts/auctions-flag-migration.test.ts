import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { DEFAULT_FEATURE_FLAGS } from '../../services/featureFlags.js';

// #94: after a fresh migrate the `auctions` flag row exists (disabled), so it
// shows up in GET /api/admin/feature-flags without anyone creating it by hand.
// #324 installs the `seasonal-themes` row the same way. Runs against its own
// migrated temp database so shared-suite row cleanup cannot affect it.
const serverDir = fileURLToPath(new URL('../../', import.meta.url));
const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');

let dir: string;
let db: PrismaClient;

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'auctions-flag-migration-'));
  const url = `file:${path.join(dir, 'flags.db')}`;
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

it('a fresh migrate seeds the disabled auctions flag row with its description', async () => {
  const row = await db.featureFlag.findUnique({ where: { name: 'auctions' } });
  const description = DEFAULT_FEATURE_FLAGS.find((flag) => flag.name === 'auctions')!.description;
  expect(row).toMatchObject({ name: 'auctions', is_enabled: false, description });
});

it('a fresh migrate still seeds the historical seasonal-themes flag row, disabled (#324; retired by #402)', async () => {
  // The row is migration history: the flag is retired (the Event field themes
  // the site now) but the seeded migration is never removed destructively.
  const row = await db.featureFlag.findUnique({ where: { name: 'seasonal-themes' } });
  expect(row).toMatchObject({
    name: 'seasonal-themes',
    is_enabled: false,
    description:
      'Winter/Summer seasonal theme overlay on top of the light/dark mode. Visitors can opt out locally; disabling this flag turns seasonal theming off site-wide.',
  });
  // retired: no longer part of the flag catalog the code consults
  expect(DEFAULT_FEATURE_FLAGS.map((flag) => flag.name)).not.toContain('seasonal-themes');
});
