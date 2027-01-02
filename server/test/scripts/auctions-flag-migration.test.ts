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

it('a fresh migrate seeds the seasonal-themes flag row, disabled (#324)', async () => {
  // The row comes from the seeding migration and the flag is catalogued again
  // (the site-wide seasonal switch): the catalog description must agree with
  // the migration's seeded one.
  const row = await db.featureFlag.findUnique({ where: { name: 'seasonal-themes' } });
  const description = DEFAULT_FEATURE_FLAGS.find(
    (flag) => flag.name === 'seasonal-themes',
  )!.description;
  expect(row).toMatchObject({ name: 'seasonal-themes', is_enabled: false, description });
  expect(description).toBe(
    'Winter/Summer seasonal theme overlay on top of the light/dark mode. Visitors can opt out locally; disabling this flag turns seasonal theming off site-wide.',
  );
  // part of the flag catalog the code consults
  expect(DEFAULT_FEATURE_FLAGS.map((flag) => flag.name)).toContain('seasonal-themes');
});

it('a fresh migrate leaves no event-total flag row (#581: removed again after its seed)', async () => {
  // The seed migration's row is deleted by
  // 20261227000000_remove_event_total_flag: the total raised is always shown.
  const row = await db.featureFlag.findUnique({ where: { name: 'event-total' } });
  expect(row).toBeNull();
  expect(DEFAULT_FEATURE_FLAGS.map((flag) => flag.name)).not.toContain('event-total');
});

it('a fresh migrate seeds the auto-approve-custom-entries flag row, enabled by default', async () => {
  // On keeps each poll's own auto-approve write-ins setting; off is a
  // site-wide kill switch over it. The row must exist after migrate so an
  // operator can switch it off without creating it by hand.
  const row = await db.featureFlag.findUnique({ where: { name: 'auto-approve-custom-entries' } });
  const description = DEFAULT_FEATURE_FLAGS.find(
    (flag) => flag.name === 'auto-approve-custom-entries',
  )!.description;
  expect(row).toMatchObject({ name: 'auto-approve-custom-entries', is_enabled: true, description });
});
