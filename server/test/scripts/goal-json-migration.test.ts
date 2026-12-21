import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, expect, it } from 'vitest';

// #510 follow-up: a pooled pledge confirmed, or a pool-credit batch applied,
// before the goal -> target rename keeps "GOAL"/"goal" in its stored JSON.
// The follow-up migration rewrites those tokens so fulfillment and batch
// retries match the renamed rows. The schema is unchanged, so the current
// client can write the pre-migration rows.
const serverDir = fileURLToPath(new URL('../../', import.meta.url));
const prismaCli = createRequire(import.meta.url).resolve('prisma/build/index.js');
const PREVIOUS = '20261219200000_rename_goal_to_target';

let dir: string;
let db: PrismaClient;

const oldPlan = {
  pledge_amount_cents: 1000,
  selections: [
    // Opaque item data with a "goal" key: PledgeItem.data must keep matching it.
    { kind: 'GOAL', target_id: 't1', amount_cents: 500, insertion_order: 0, data: { goal: 1 } },
    // A write-in whose text happens to read like a token stays as typed.
    {
      kind: 'POLL_CUSTOM',
      target_id: 'p1',
      amount_cents: 500,
      insertion_order: 1,
      data: { label: '"kind":"GOAL" and "goal": GOAL' },
    },
  ],
  usage_cents: { reward: 0, poll: 500, goal: 500 },
  overage_cents: { reward: 0, poll: 0, goal: 0 },
  top_up_rows: [],
  wallet_applied_cents: 0,
  new_money_cents: 1000,
  requires_shipping: false,
};

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'goal-json-migration-'));
  const url = `file:${path.join(dir, 'history.db')}`;
  const deploy = (schema: string) =>
    execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy', '--schema', schema], {
      cwd: serverDir,
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'pipe',
    });
  cpSync(path.join(serverDir, 'prisma/schema.prisma'), path.join(dir, 'schema.prisma'));
  const migrations = path.join(serverDir, 'prisma/migrations');
  for (const name of readdirSync(migrations))
    if (name === 'migration_lock.toml' || name <= PREVIOUS)
      cpSync(path.join(migrations, name), path.join(dir, 'migrations', name), { recursive: true });
  deploy(path.join(dir, 'schema.prisma'));

  db = new PrismaClient({ datasourceUrl: url });
  const donor = await db.donor.create({ data: { email: 'history@example.com' } });
  const event = await db.event.create({ data: { name: 'History', slug: 'history' } });
  const pledge = await db.pendingPledge.create({
    data: {
      pledge_token: 'old-token',
      format: 'POOLED',
      pledge_amount_cents: 1000,
      new_money_cents: 1000,
      draft_id: 'old-draft',
      confirmed_plan: JSON.stringify(oldPlan),
      expires_at: new Date(Date.now() + 3_600_000),
    },
  });
  // The rename migration already made the column TARGET; data is the same
  // JSON.stringify text fulfillment compares against the plan's copy.
  await db.pledgeItem.create({
    data: {
      pledge_id: pledge.id,
      kind: 'TARGET',
      target_id: 't1',
      amount_cents: 500,
      data: JSON.stringify(oldPlan.selections[0]!.data),
    },
  });
  await db.poolCreditBatch.create({
    data: {
      donor_id: donor.id,
      event_id: event.id,
      idempotency_key: 'old-batch',
      request_data: JSON.stringify({
        event_id: event.id,
        reviewed_credit_cents: { reward: 0, poll: 0, goal: 300 },
        selections: [{ kind: 'GOAL', target_id: 't1', amount_cents: 300 }],
      }),
      result_data: JSON.stringify({
        batch_id: 'b1',
        spent_cents: { reward: 0, poll: 0, goal: 300 },
        claim_ids: [],
        vote_ids: [],
        contribution_ids: ['c1'],
        donation_ids: [],
      }),
    },
  });
  deploy(path.join(serverDir, 'prisma/schema.prisma'));
}, 120_000);

afterAll(async () => {
  await db.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

it('rewrites GOAL/goal in a stored confirmed_plan and keeps donor text as typed', async () => {
  const row = await db.pendingPledge.findUniqueOrThrow({ where: { pledge_token: 'old-token' } });
  const plan = JSON.parse(row.confirmed_plan!);
  expect(plan.selections[0].kind).toBe('TARGET');
  expect(plan.selections[1].data.label).toBe('"kind":"GOAL" and "goal": GOAL');
  expect(plan.usage_cents).toEqual({ reward: 0, poll: 500, target: 500 });
  expect(plan.overage_cents).toEqual({ reward: 0, poll: 0, target: 0 });
  // Fulfillment's check: PledgeItem.data === JSON.stringify(selection.data).
  const item = await db.pledgeItem.findFirstOrThrow({ where: { pledge_id: row.id } });
  expect(item.data).toBe(JSON.stringify(plan.selections[0].data));
});

it('rewrites GOAL/goal in a stored pool-credit batch request and result', async () => {
  const batch = await db.poolCreditBatch.findFirstOrThrow({
    where: { idempotency_key: 'old-batch' },
  });
  const request = JSON.parse(batch.request_data);
  expect(request.reviewed_credit_cents).toEqual({ reward: 0, poll: 0, target: 300 });
  expect(request.selections[0].kind).toBe('TARGET');
  expect(JSON.parse(batch.result_data!).spent_cents).toEqual({ reward: 0, poll: 0, target: 300 });
});
