import { afterAll, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import prisma from '../../lib/prisma.js';
import { parseCredential } from '../../lib/authHeader.js';
import {
  authenticateServiceToken,
  createServiceToken,
  revokeServiceToken,
  rotateServiceToken,
} from '../../lib/serviceTokens.js';
import {
  exportDemoState,
  importDemoState,
  isSimulatorDonorEmail,
  pinAgentDonor,
  FEEDBACK_AGENT_EMAIL,
  type PreservedDemoState,
  type PreservedDonor,
} from '../../services/demoState.js';

// One scenario, played across a simulated demo reset:
// - a donor no seed created (a real tester) survives with role, wallet and
//   login token — and its pledge hold is released back to the Wallet,
// - a demo fixture donor is re-created by the seed and keeps the seed's fresh
//   state (the snapshot must not overwrite it),
// - a simulator donor is dropped (synthetic traffic, never restored),
// - feedback rows survive with the sender remapped by email,
// - a feature-flag toggle survives, winning over the re-seeded default.

const run = crypto.randomUUID().slice(0, 8);
const REAL_EMAIL = `demo-state-real-${run}@example.com`;
const FIXTURE_EMAIL = `demo-state-fixture-${run}@example.com`;
const SIM_EMAIL = `sim-${run}+donor1@demo.test`;
const FLAG_NAME = `demo-state-flag-${run}`;
const NEW_FLAG_NAME = `demo-state-new-flag-${run}`;
const SEED_FLAG_NAME = `demo-state-seed-flag-${run}`;

const CREATED_AT = new Date('2026-11-01T12:00:00.000Z');
const REAL_ID = `11111111-1111-4111-8111-11111111${run.slice(0, 4)}`;
const FIXTURE_ID = `22222222-2222-4222-8222-22222222${run.slice(0, 4)}`;
const SIM_ID = `33333333-3333-4333-8333-33333333${run.slice(0, 4)}`;
const FEEDBACK_IDS = [
  `44444444-4444-4444-8444-44444444${run.slice(0, 4)}`,
  `55555555-5555-4555-8555-55555555${run.slice(0, 4)}`,
  `66666666-6666-4666-8666-66666666${run.slice(0, 4)}`,
];

async function wipeScenario() {
  await prisma.feedback.deleteMany({ where: { id: { in: FEEDBACK_IDS } } });
  await prisma.donor.deleteMany({
    where: { email: { in: [REAL_EMAIL, FIXTURE_EMAIL, SIM_EMAIL] } },
  });
  await prisma.featureFlag.deleteMany({
    where: { name: { in: [FLAG_NAME, NEW_FLAG_NAME, SEED_FLAG_NAME] } },
  });
}

afterAll(async () => {
  await wipeScenario();
  await prisma.$disconnect();
});

describe('demoState', () => {
  it('isSimulatorDonorEmail matches only the simulator donor namespace', () => {
    expect(isSimulatorDonorEmail(SIM_EMAIL)).toBe(true);
    expect(isSimulatorDonorEmail('sim-abc+x@example.test')).toBe(false);
    expect(isSimulatorDonorEmail(REAL_EMAIL)).toBe(false);
  });

  it('pins the feedback agent donor to the distributed token, creating it once', async () => {
    await prisma.donor.deleteMany({ where: { email: FEEDBACK_AGENT_EMAIL } });
    try {
      await expect(pinAgentDonor(undefined)).rejects.toThrow(/DONO_FEEDBACK_AGENT_TOKEN/);
      expect(await prisma.donor.findUnique({ where: { email: FEEDBACK_AGENT_EMAIL } })).toBeNull();

      await pinAgentDonor(`agent-token-${run}`);
      expect(
        await prisma.donor.findUnique({ where: { email: FEEDBACK_AGENT_EMAIL } }),
      ).toMatchObject({
        role: 'ADMIN',
        email_verified: true,
        magic_token: `agent-token-${run}`,
        is_frozen: false,
      });

      // A rotated operator token re-pins the existing row instead of adding one.
      await pinAgentDonor(`rotated-token-${run}`);
      expect(
        await prisma.donor.findUnique({ where: { email: FEEDBACK_AGENT_EMAIL } }),
      ).toMatchObject({ role: 'ADMIN', magic_token: `rotated-token-${run}` });
      expect(await prisma.donor.count({ where: { email: FEEDBACK_AGENT_EMAIL } })).toBe(1);
    } finally {
      await prisma.donor.deleteMany({ where: { email: FEEDBACK_AGENT_EMAIL } });
    }
  });

  it('carries flags, non-demo donors and feedback across a demo reset', async () => {
    await wipeScenario();
    await prisma.featureFlag.create({
      data: { name: FLAG_NAME, description: 'operator toggle', is_enabled: false },
    });
    await prisma.featureFlag.create({
      data: { name: NEW_FLAG_NAME, description: 'added after the snapshot', is_enabled: true },
    });
    await prisma.donor.create({
      data: {
        id: REAL_ID,
        email: REAL_EMAIL,
        role: 'MODERATOR',
        email_verified: true,
        total_donated: 5000,
        balance_remaining: 1000,
        // 500 cents of it backs a pledge (a PendingPledge), which the reset wipes.
        balance_held_cents: 500,
        magic_token: `demo-state-token-${run}`,
        created_at: CREATED_AT,
      },
    });
    await prisma.donor.create({
      data: { id: FIXTURE_ID, email: FIXTURE_EMAIL, total_donated: 2500, balance_remaining: 2500 },
    });
    await prisma.donor.create({ data: { id: SIM_ID, email: SIM_EMAIL } });
    await prisma.feedback.create({
      data: {
        id: FEEDBACK_IDS[0],
        sender_id: REAL_ID,
        message: 'from the real tester',
        route: '/admin',
        screenshot_path: `${run}/shot.png`,
        snapshot_path: `${run}/snap.html`,
        status: 'SEEN',
        created_at: CREATED_AT,
      },
    });
    await prisma.feedback.create({
      data: { id: FEEDBACK_IDS[1], sender_id: FIXTURE_ID, message: 'from a demo donor' },
    });
    await prisma.feedback.create({
      data: { id: FEEDBACK_IDS[2], sender_id: SIM_ID, message: 'from a simulator donor' },
    });

    const exported = await exportDemoState();

    // The snapshot is scoped to this scenario's rows: the test database is
    // shared with every other test file, whose rows must not round-trip here.
    const snapshot: PreservedDemoState = {
      ...exported,
      feature_flags: exported.feature_flags.filter((flag) =>
        [FLAG_NAME, NEW_FLAG_NAME].includes(flag.name),
      ),
      donors: exported.donors.filter((donor) => [REAL_EMAIL, FIXTURE_EMAIL].includes(donor.email)),
      feedback: exported.feedback.filter((row) => FEEDBACK_IDS.includes(row.id)),
    };
    // Simulator donors are excluded at export; carry one anyway to prove the
    // restore drops it even when a snapshot has it.
    const simDonor: PreservedDonor = {
      id: SIM_ID,
      email: SIM_EMAIL,
      total_donated: 0,
      balance_remaining: 0,
      balance_held_cents: 0,
      magic_token: null,
      token_expires_at: null,
      role: 'USER',
      email_verified: false,
      is_frozen: false,
      created_at: CREATED_AT.toISOString(),
    };

    expect(
      exported.donors.some((donor) => isSimulatorDonorEmail(donor.email)),
      'export must skip simulator donors',
    ).toBe(false);
    expect(exported.donors.find((donor) => donor.email === REAL_EMAIL)).toMatchObject({
      id: REAL_ID,
      role: 'MODERATOR',
      email_verified: true,
      total_donated: 5000,
      balance_remaining: 1000,
      balance_held_cents: 500,
      created_at: CREATED_AT.toISOString(),
    });
    expect(
      exported.feedback.find((row) => row.id === FEEDBACK_IDS[1])?.sender_email,
      'feedback carries the sender by email so the restore can remap it',
    ).toBe(FIXTURE_EMAIL);

    // --- the demo reset: the volume is dropped, then the seed runs again ---
    await wipeScenario();
    await prisma.featureFlag.create({
      data: { name: FLAG_NAME, description: 'operator toggle', is_enabled: true },
    });
    await prisma.featureFlag.create({
      data: { name: SEED_FLAG_NAME, description: 'seeded default', is_enabled: true },
    });
    // The seed re-created the fixture donor with a fresh id and fresh state.
    const reseededFixture = await prisma.donor.create({
      data: { email: FIXTURE_EMAIL, total_donated: 2600, balance_remaining: 2600 },
    });

    const summary = await importDemoState({ ...snapshot, donors: [...snapshot.donors, simDonor] });
    expect(summary).toMatchObject({
      flags: 2,
      donors_restored: 1,
      donors_skipped: 2,
      feedback_restored: 3,
    });

    // Flags: the snapshot's toggle wins over the re-seeded default, and a
    // flag the snapshot does not know keeps its seeded state.
    expect(await prisma.featureFlag.findUnique({ where: { name: FLAG_NAME } })).toMatchObject({
      is_enabled: false,
    });
    expect(await prisma.featureFlag.findUnique({ where: { name: NEW_FLAG_NAME } })).toMatchObject({
      is_enabled: true,
    });
    expect(await prisma.featureFlag.findUnique({ where: { name: SEED_FLAG_NAME } })).toMatchObject({
      is_enabled: true,
    });

    // The non-demo donor is back: same id (feedback links to it), same role,
    // token and totals, and the pledge hold released into the Wallet.
    expect(await prisma.donor.findUnique({ where: { email: REAL_EMAIL } })).toMatchObject({
      id: REAL_ID,
      role: 'MODERATOR',
      email_verified: true,
      total_donated: 5000,
      balance_remaining: 1500,
      balance_held_cents: 0,
      magic_token: `demo-state-token-${run}`,
      created_at: CREATED_AT,
    });

    // The fixture donor keeps the seed's fresh state; the simulator donor is
    // never created.
    expect(await prisma.donor.findUnique({ where: { email: FIXTURE_EMAIL } })).toMatchObject({
      id: reseededFixture.id,
      total_donated: 2600,
      balance_remaining: 2600,
    });
    expect(await prisma.donor.findUnique({ where: { email: SIM_EMAIL } })).toBeNull();

    // Feedback rows are back with the sender remapped by email: to the
    // restored donor's preserved id, to the re-seeded fixture donor's NEW id,
    // and to null when the sender (a simulator donor) does not exist.
    const restoredFeedback = await prisma.feedback.findMany({
      where: { id: { in: FEEDBACK_IDS } },
    });
    expect(restoredFeedback).toHaveLength(3);
    expect(restoredFeedback.find((row) => row.id === FEEDBACK_IDS[0])).toMatchObject({
      sender_id: REAL_ID,
      message: 'from the real tester',
      route: '/admin',
      screenshot_path: `${run}/shot.png`,
      snapshot_path: `${run}/snap.html`,
      status: 'SEEN',
      created_at: CREATED_AT,
    });
    expect(restoredFeedback.find((row) => row.id === FEEDBACK_IDS[1])?.sender_id).toBe(
      reseededFixture.id,
    );
    expect(restoredFeedback.find((row) => row.id === FEEDBACK_IDS[2])?.sender_id).toBeNull();

    // Idempotent: re-running the same snapshot restores nothing new and never
    // duplicates a row.
    const again = await importDemoState({ ...snapshot, donors: [...snapshot.donors, simDonor] });
    expect(again).toMatchObject({ donors_restored: 0, donors_skipped: 3, feedback_restored: 3 });
    expect(await prisma.feedback.count({ where: { id: { in: FEEDBACK_IDS } } })).toBe(3);
    expect(await prisma.donor.count({ where: { email: REAL_EMAIL } })).toBe(1);
  });

  it('carries Service tokens across a reset without rolling back a live one', async () => {
    const authenticates = async (secret: string) => {
      const credential = parseCredential({
        headers: { authorization: `Bearer ${secret}` },
      } as never);
      if (credential?.kind !== 'service-token') throw new Error('not a Service token');
      return Boolean(await authenticateServiceToken(credential));
    };
    const create = (name: string) =>
      createServiceToken({
        name: `${name}-${run}`,
        scopes: ['admin:donations'],
        expiresAt: new Date('2099-01-01T00:00:00.000Z'),
        createdBy: 'admin',
      });
    const live = await create('demo-state-live');
    const revoked = await create('demo-state-revoked');
    await revokeServiceToken(revoked.id, 'admin');
    const where = { id: { in: [live.id, revoked.id] } };
    try {
      const exported = await exportDemoState();
      expect(JSON.stringify(exported)).not.toContain(live.secret);
      const snapshot: PreservedDemoState = {
        ...exported,
        feature_flags: [],
        donors: [],
        feedback: [],
        service_tokens: exported.service_tokens!.filter((t) => where.id.in.includes(t.id)),
      };
      const before = await prisma.serviceToken.findMany({ where, orderBy: { name: 'asc' } });

      await prisma.serviceToken.deleteMany({ where });
      expect(await importDemoState(snapshot)).toMatchObject({
        service_tokens_restored: 2,
        service_tokens_skipped: 0,
      });
      expect(await prisma.serviceToken.findMany({ where, orderBy: { name: 'asc' } })).toEqual(
        before,
      );
      expect(await authenticates(live.secret)).toBe(true);
      expect(await authenticates(revoked.secret)).toBe(false);

      // Rotated after the snapshot: a second restore must not revive the old secret.
      await rotateServiceToken(live.id);
      expect(await importDemoState(snapshot)).toMatchObject({
        service_tokens_restored: 0,
        service_tokens_skipped: 2,
      });
      expect(await authenticates(live.secret)).toBe(false);

      // A snapshot from before Service tokens were preserved still restores.
      const older = { ...snapshot, service_tokens: undefined };
      expect(await importDemoState(older)).toMatchObject({ service_tokens_restored: 0 });
    } finally {
      await prisma.serviceToken.deleteMany({ where });
    }
  });
});
