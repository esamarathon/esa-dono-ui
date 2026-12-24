import { beforeAll, afterAll, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import crypto from 'node:crypto';
import prisma from '../../lib/prisma.js';
import adminRouter from '../../routes/admin.js';
import pledgeRouter from '../../routes/pledge.js';
import rewardsRouter from '../../routes/rewards.js';
import pollsRouter from '../../routes/polls.js';
import targetsRouter from '../../routes/targets.js';
import eventsRouter from '../../routes/events.js';
import { createTestChannel, DEFAULT_EVENT_ID, ensureDefaultEvent } from '../helpers/fixtures.js';

beforeAll(async () => {
  await ensureDefaultEvent(prisma);
});

vi.mock('../../services/email.js', () => ({ sendMagicLink: vi.fn().mockResolvedValue(undefined) }));
const exec = promisify(execFile);
afterAll(() => prisma.$disconnect());

it('the demo bootstrap creates an active public Event with both Channels before seeding incentives', async () => {
  const original = await prisma.event.findUnique({ where: { slug: 'default-event' } });
  const other = await prisma.event.create({
    data: { name: 'Another Event', slug: `another-${crypto.randomUUID()}` },
  });
  const app = express();
  app.use(express.json());
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api/admin', adminRouter);
  app.use('/api/events', eventsRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture address');
  try {
    const source = await readFile(new URL('../../../seed-dev.sh', import.meta.url), 'utf8');
    const shell =
      source.slice(0, source.indexOf('# --- Test images ---')) +
      source.slice(source.indexOf('# --- Channels ---'), source.indexOf('# --- Rewards ---'));
    await exec('bash', ['-c', shell, 'seed-dev.sh', `http://127.0.0.1:${address.port}`], {
      env: { ...process.env, ADMIN_API_KEY: 'test-admin-key' },
    });
    const response = await request(app).get('/api/events');
    expect(response.status).toBe(200);
    const event = await prisma.event.findUniqueOrThrow({ where: { slug: 'default-event' } });
    const channels = await prisma.channel.findMany({
      where: { slug: { in: ['main-marathon', 'bonus-stream'] } },
    });
    expect(channels).toHaveLength(2);
    expect(channels).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: '00000000-0000-4000-8000-000000000101',
          slug: 'main-marathon',
          event_id: event.id,
          is_active: true,
        }),
        expect.objectContaining({
          id: '00000000-0000-4000-8000-000000000102',
          slug: 'bonus-stream',
          event_id: event.id,
          is_active: true,
        }),
      ]),
    );
    const main = channels.find((channel) => channel.slug === 'main-marathon')!;
    // #286: without DEMO_SCHEDULE_SLUG the fields stay empty, so the strip hides.
    expect(main.schedule_slug).toBeNull();
    expect(main.schedule_stream_id).toBeNull();
    expect(event).toMatchObject({ is_active: true, primary_channel_id: main.id });
    expect(response.body).toContainEqual(
      expect.objectContaining({
        id: event.id,
        primary_channel_id: main.id,
        channels: expect.arrayContaining([
          expect.objectContaining({ slug: 'main-marathon' }),
          expect.objectContaining({ slug: 'bonus-stream' }),
        ]),
      }),
    );
    // #286: DEMO_SCHEDULE_SLUG (and the optional DEMO_SCHEDULE_STREAM_ID) seed
    // the demo Channels' Crew Corner schedule mapping, so the nightly staging
    // reset keeps the "Live / Up next" strip configured.
    await prisma.event.updateMany({
      where: { slug: 'default-event' },
      data: { primary_channel_id: null },
    });
    await prisma.channel.deleteMany({ where: { slug: { in: ['main-marathon', 'bonus-stream'] } } });
    await exec('bash', ['-c', shell, 'seed-dev.sh', `http://127.0.0.1:${address.port}`], {
      env: {
        ...process.env,
        ADMIN_API_KEY: 'test-admin-key',
        DEMO_SCHEDULE_SLUG: 'demo-schedule',
        DEMO_SCHEDULE_STREAM_ID: '3',
      },
    });
    const seeded = await prisma.channel.findMany({
      where: { slug: { in: ['main-marathon', 'bonus-stream'] } },
    });
    expect(seeded).toHaveLength(2);
    for (const channel of seeded) {
      expect(channel.schedule_slug).toBe('demo-schedule');
      expect(channel.schedule_stream_id).toBe(3);
    }
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await prisma.event.updateMany({
      where: { slug: 'default-event' },
      data: {
        is_active: original?.is_active ?? false,
        primary_channel_id: original?.primary_channel_id ?? null,
      },
    });
    await prisma.channel.deleteMany({ where: { slug: { in: ['main-marathon', 'bonus-stream'] } } });
    await prisma.event.delete({ where: { id: other.id } });
    if (!original) await prisma.event.deleteMany({ where: { slug: 'default-event' } });
  }
});

// Keep in sync with the "for word in …" loop in seed-dev.sh.
const SAMPLE_BLOCKED_WORDS = ['spoiler', 'spam', 'backseat', 'scam'];

it('seeds the charity milestone ladder as Event milestones, not targets (#499)', async () => {
  const event = await prisma.event.create({
    data: { name: 'Seed milestones', slug: `seed-ms-${crypto.randomUUID()}` },
  });
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture address');
  try {
    const source = await readFile(new URL('../../../seed-dev.sh', import.meta.url), 'utf8');
    expect(source).not.toMatch(/targets[^\n]*Charity Milestone/);
    const shell = source.slice(
      source.indexOf('# --- Milestones ---'),
      source.indexOf('# --- Webhook destination'),
    );
    const result = await exec('bash', ['-ec', shell], {
      env: {
        ...process.env,
        BASE: `http://127.0.0.1:${address.port}`,
        AUTH: 'Authorization: Bearer key_admin_test-admin-key',
        EVENT: event.id,
      },
    });
    const milestones = await prisma.milestone.findMany({
      where: { event_id: event.id },
      orderBy: { amount_cents: 'asc' },
    });
    // A ladder, not a single marker: the lowest rung keeps its #499 name and
    // the ones above it are Event milestones too (channel_id null).
    expect(milestones.map((row) => row.amount_cents)).toEqual([500000, 1000000, 2500000, 10000000]);
    expect(milestones[0]).toMatchObject({
      title: 'Charity Milestone — $5,000 Total',
      is_active: true,
      channel_id: null,
    });
    for (const milestone of milestones) expect(result.stdout).toContain(milestone.id);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await prisma.milestone.deleteMany({ where: { event_id: event.id } });
    await prisma.event.delete({ where: { id: event.id } });
  }
});

it('seeds sample blocked words idempotently (a re-seed skips existing words)', async () => {
  // Clean slate: the demo-bootstrap test above runs the same slice and leaves
  // the sample words behind.
  await prisma.blockedWord.deleteMany({ where: { word: { in: SAMPLE_BLOCKED_WORDS } } });
  const app = express();
  app.use(express.json());
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api/admin', adminRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture address');
  try {
    const source = await readFile(new URL('../../../seed-dev.sh', import.meta.url), 'utf8');
    const shell =
      source.slice(0, source.indexOf('# --- Test images ---')) +
      source.slice(source.indexOf('# --- Blocked words ---'), source.indexOf('# --- Rewards ---'));
    const run = () =>
      exec('bash', ['-c', shell, 'seed-dev.sh', `http://127.0.0.1:${address.port}`], {
        env: { ...process.env, ADMIN_API_KEY: 'test-admin-key' },
      });
    await run(); // fresh seed: creates the rows
    await run(); // re-seed: skips existing words instead of failing on the 409
    const rows = await prisma.blockedWord.findMany({
      where: { word: { in: SAMPLE_BLOCKED_WORDS } },
    });
    expect(rows.map((row) => row.word).sort()).toEqual([...SAMPLE_BLOCKED_WORDS].sort());
  } finally {
    await prisma.blockedWord.deleteMany({ where: { word: { in: SAMPLE_BLOCKED_WORDS } } });
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

it.each([503, 200])(
  'the demo bootstrap fails on an unusable Channel response (HTTP %i)',
  async (status) => {
    const app = express();
    app.get('/api/health', (_req, res) => res.json({ ok: true }));
    app.get('/api/admin/events', (_req, res) =>
      res.json([{ slug: 'default-event', id: 'demo-event' }]),
    );
    app.post('/api/admin/channels', (_req, res) =>
      res.status(status).json({ error: 'Channel unavailable' }),
    );
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing fixture address');
    try {
      const source = await readFile(new URL('../../../seed-dev.sh', import.meta.url), 'utf8');
      const shell =
        source.slice(0, source.indexOf('# --- Test images ---')) +
        source.slice(source.indexOf('# --- Channels ---'), source.indexOf('# --- Rewards ---'));
      await expect(
        exec('bash', ['-c', shell, 'seed-dev.sh', `http://127.0.0.1:${address.port}`], {
          env: { ...process.env, ADMIN_API_KEY: 'test-admin-key' },
        }),
      ).rejects.toMatchObject({
        code: expect.any(Number),
        stdout: expect.not.stringContaining('   Channels:'),
      });
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  },
);

it('the exact demo claim/vote/contribution/summary shell completes with a cash-funded physical pledge, never a Wallet bypass', async () => {
  const main = await createTestChannel(prisma);
  const bonus = await createTestChannel(prisma);
  const donors = await Promise.all(
    [
      { email: 'alice@example.com', balance_remaining: 13000 },
      { email: 'bob@example.com', balance_remaining: 6000 },
      { email: 'carol@example.com', balance_remaining: 3500 },
      { email: 'dave@example.com', balance_remaining: 20000 },
      { email: 'eve@example.com', balance_remaining: 7500 },
    ].map((data) =>
      prisma.donor.create({
        data: {
          ...data,
          magic_token: crypto.randomUUID(),
          token_expires_at: new Date(Date.now() + 3600000),
        },
      }),
    ),
  );
  const rewards = await Promise.all(
    [
      { title: 'Pet the Frog', type: 'DIGITAL', cost_cents: 1000 },
      { title: 'Pet the Dog', type: 'DIGITAL', cost_cents: 1000 },
      {
        title: 'ESA T-Shirt',
        type: 'PHYSICAL',
        cost_cents: 2500,
        quantity_total: 500,
        max_per_account: 1,
        channel_id: main.id,
        option_sets: '[{"name":"size","values":["S","M","L","XL","2XL"]}]',
        variants: {
          create: ['S', 'M', 'L', 'XL', '2XL'].map((size, index) => ({
            options: JSON.stringify({ size }),
            options_key: `size=${size}`,
            sort_order: index,
          })),
        },
      },
      { title: 'Crochet Chocobo', type: 'CUSTOM', cost_cents: 5000 },
      {
        title: 'Commemorative Badge',
        type: 'DIGITAL',
        cost_cents: 1500,
        option_sets: '[{"name":"finish","values":["Gold","Silver","Bronze"]}]',
        variants: {
          create: [
            { options: '{"finish":"Gold"}', options_key: 'finish=Gold', quantity_total: 1000 },
            { options: '{"finish":"Silver"}', options_key: 'finish=Silver' },
            { options: '{"finish":"Bronze"}', options_key: 'finish=Bronze' },
          ],
        },
      },
    ].map((data) => prisma.reward.create({ data: { ...data, event_id: main.event_id } })),
  );
  const goldVariant = await prisma.rewardVariant.findFirstOrThrow({
    where: { reward_id: rewards[4]!.id, options_key: 'finish=Gold' },
  });
  const shirtLargeVariant = await prisma.rewardVariant.findFirstOrThrow({
    where: { reward_id: rewards[2]!.id, options_key: 'size=L' },
  });
  // The three bid shapes the seed creates: a closing choice on Stream 1, a
  // two-sided war on Stream 2, and a shared naming bid with moderated write-ins.
  const polls = await Promise.all([
    prisma.poll.create({
      data: {
        title: 'Pick the Language',
        event_id: DEFAULT_EVENT_ID,
        channel_id: main.id,
        options: {
          create: ['English', 'German', 'French', 'Italian', 'Spanish'].map((label) => ({
            label,
          })),
        },
      },
      include: { options: true },
    }),
    prisma.poll.create({
      data: {
        title: 'Character Colour',
        event_id: DEFAULT_EVENT_ID,
        channel_id: bonus.id,
        options: {
          create: ['Blue', 'Red', 'Pink', 'Green', 'Purple', 'Yellow'].map((label) => ({ label })),
        },
      },
      include: { options: true },
    }),
    prisma.poll.create({
      data: {
        title: 'Name the Trainer',
        event_id: DEFAULT_EVENT_ID,
        allow_custom_entries: true,
        max_entry_chars: 10,
        auto_approve: false,
        options: {
          create: ['Plum', 'Growlithe', 'Ducknose'].map((label) => ({ label })),
        },
      },
      include: { options: true },
    }),
    prisma.poll.create({
      data: {
        title: 'Name the Base',
        event_id: DEFAULT_EVENT_ID,
        channel_id: main.id,
        options: {
          create: ['Ykw-I-die-hard', 'Skadoodle', 'Plum'].map((label) => ({ label })),
        },
      },
      include: { options: true },
    }),
    prisma.poll.create({
      data: {
        title: 'Name the Party',
        event_id: DEFAULT_EVENT_ID,
        options: {
          create: ['Zidane', 'Vivi', 'Steiner', 'Garnet'].map((label) => ({ label })),
        },
      },
      include: { options: true },
    }),
  ]);
  const targets = await Promise.all(
    [
      { title: 'Softlock% Showcase', target_cents: 25000, channel_id: bonus.id },
      { title: 'Bonus Run', target_cents: 100000 },
    ].map((data) => prisma.fundTarget.create({ data: { ...data, event_id: main.event_id } })),
  );
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRouter);
  app.use('/api/pledge', pledgeRouter);
  app.use('/api/rewards', rewardsRouter);
  app.use('/api/polls', pollsRouter);
  app.use('/api/targets', targetsRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture address');
  const imageDir = await mkdtemp(join(tmpdir(), 'seed-physical-'));
  try {
    // A named size variant: a reward with variant rows rejects a variant-less
    // claim earlier, so the physical guard is the one this probe must hit.
    const bypass = await request(app)
      .post(`/api/rewards/${rewards[2]!.id}/claim`)
      .set('Authorization', `Bearer ${donors[3]!.magic_token}`)
      .send({
        channel_id: main.id,
        variant_id: shirtLargeVariant.id,
        claim_data: { name: 'Dave Smith' },
      });
    expect(bypass.status).toBe(400);
    expect(bypass.body.error).toMatch(/Physical rewards require a cash-funded pledge/);
    expect(await prisma.rewardClaim.count({ where: { reward_id: rewards[2]!.id } })).toBe(0);
    expect(await prisma.donor.findUniqueOrThrow({ where: { id: donors[3]!.id } })).toMatchObject({
      balance_remaining: 20000,
    });
    const source = await readFile(new URL('../../../seed-dev.sh', import.meta.url), 'utf8');
    const shell = `${source.split('\n').find((line) => line.startsWith('mask()'))}\n${source.slice(source.indexOf('# --- Reward claims ---'))}`;
    const result = await exec('bash', ['-ec', shell], {
      env: {
        ...process.env,
        BASE: `http://127.0.0.1:${address.port}`,
        CLIENT: 'http://127.0.0.1:1',
        AUTH: 'Authorization: Bearer key_admin_test-admin-key',
        KEY: 'test-admin-key',
        IMG_DIR: imageDir,
        C_MAIN: main.id,
        C_BONUS: bonus.id,
        ALICE: donors[0]!.magic_token!,
        BOB: donors[1]!.magic_token!,
        CAROL: donors[2]!.magic_token!,
        DAVE: donors[3]!.magic_token!,
        EVE: donors[4]!.magic_token!,
        R_FROG: rewards[0]!.id,
        R_DOG: rewards[1]!.id,
        R_SHIRT: rewards[2]!.id,
        V_SHIRT_L: shirtLargeVariant.id,
        R_COSTUME: rewards[3]!.id,
        R_BADGE: rewards[4]!.id,
        V_BADGE_GOLD: goldVariant.id,
        P1: polls[0]!.id,
        P2: polls[1]!.id,
        P3: polls[2]!.id,
        P4: polls[3]!.id,
        P5: polls[4]!.id,
        OPT_EN: polls[0]!.options[0]!.id,
        OPT_DE: polls[0]!.options[1]!.id,
        OPT_FR: polls[0]!.options[2]!.id,
        OPT_IT: polls[0]!.options[3]!.id,
        OPT_SP: polls[0]!.options[4]!.id,
        OPT_BLUE: polls[1]!.options[0]!.id,
        OPT_RED: polls[1]!.options[1]!.id,
        OPT_PLUM: polls[2]!.options[0]!.id,
        OPT_BASE: polls[3]!.options[1]!.id,
        OPT_PARTY: polls[4]!.options[3]!.id,
        G1: targets[0]!.id,
        G2: targets[1]!.id,
      },
    });
    expect(result.stdout).toContain('6 claims created.');
    expect(result.stdout).toContain('5 contributions made.');
    expect(result.stdout).toContain('==> Done. Summary:');
    expect(result.stdout).toContain('Admin panel:');
    const claim = await prisma.rewardClaim.findFirstOrThrow({
      where: { reward_id: rewards[2]!.id },
      include: { donation: { include: { pledge: true } } },
    });
    expect(claim).toMatchObject({
      amount_cents: 2500,
      variant_id: shirtLargeVariant.id,
      donation: {
        amount_cents: 2500,
        pledge_amount_cents: 2500,
        wallet_applied_cents: 0,
        wallet_credit_granted_cents: 0,
        pledge: { status: 'FULFILLED', requires_shipping: true },
      },
    });
    expect(
      await prisma.rewardClaim.count({ where: { donor_id: { in: donors.map((d) => d.id) } } }),
    ).toBe(6);
    expect(await prisma.donor.findUniqueOrThrow({ where: { id: donors[3]!.id } })).toMatchObject({
      balance_remaining: 3000,
    });
    expect(
      await prisma.fundTarget.findUniqueOrThrow({ where: { id: targets[1]!.id } }),
    ).toMatchObject({
      current_cents: 5500,
    });
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await rm(imageDir, { recursive: true, force: true });
    const donorIds = donors.map((d) => d.id);
    await prisma.rewardClaim.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.pollVote.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.pollOption.deleteMany({ where: { custom_entry: { donor_id: { in: donorIds } } } });
    await prisma.pollCustomEntry.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.fundContribution.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.balanceAdjustment.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.pendingPledge.deleteMany({ where: { channel_id: main.id } });
    await prisma.donation.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.donor.deleteMany({ where: { id: { in: donorIds } } });
    await prisma.reward.deleteMany({ where: { id: { in: rewards.map((r) => r.id) } } });
    await prisma.poll.deleteMany({ where: { id: { in: polls.map((p) => p.id) } } });
    await prisma.fundTarget.deleteMany({ where: { id: { in: targets.map((g) => g.id) } } });
    await prisma.channel.deleteMany({ where: { id: { in: [main.id, bonus.id] } } });
  }
});
