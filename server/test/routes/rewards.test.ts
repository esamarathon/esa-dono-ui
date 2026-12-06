import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import crypto from 'crypto';
import rewardsRouter from '../../routes/rewards.js';
import { DEFAULT_EVENT_ID, ensureDefaultEvent, createTestChannel } from '../helpers/fixtures.js';

beforeAll(async () => {
  await ensureDefaultEvent(prisma);
});

const prisma = createDatabaseClient();

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/rewards', rewardsRouter);
  return app;
}

async function makeDonor(balanceCents: number) {
  const token = crypto.randomBytes(16).toString('hex');
  const donor = await prisma.donor.create({
    data: {
      email: `reward-${crypto.randomUUID()}@example.com`,
      balance_remaining: balanceCents,
      total_donated: balanceCents,
      magic_token: token,
      token_expires_at: new Date(Date.now() + 60_000),
    },
  });
  return { donor, token };
}

describe('Rewards routes', () => {
  // Wallet spends target one Channel (ADR-0012); the fixtures are shared incentives of its Event.
  let channelId = '';
  // Event scoping (#395): visible catalog rows live on an active Event (the
  // default Event fixture is inactive). Tracked rows are deleted in the
  // afterAll, in FK order.
  let activeEventId = '';
  let inactiveEventId = '';
  const createdEventIds: string[] = [];
  const createdRewardIds: string[] = [];
  const createdChannelIds: string[] = [];

  beforeAll(async () => {
    channelId = (await createTestChannel(prisma)).id;
    for (const [label, is_active] of [
      ['Active', true],
      ['Inactive', false],
    ] as const) {
      const suffix = crypto.randomBytes(4).toString('hex');
      const event = await prisma.event.create({
        data: {
          name: `Rewards Scoping ${label} ${suffix}`,
          slug: `rewards-scoping-${label.toLowerCase()}-${suffix}`,
          is_active,
        },
      });
      createdEventIds.push(event.id);
      if (is_active) activeEventId = event.id;
      else inactiveEventId = event.id;
    }
  });

  afterAll(async () => {
    await prisma.reward.deleteMany({ where: { id: { in: createdRewardIds } } });
    await prisma.channel.deleteMany({ where: { id: { in: createdChannelIds } } });
    await prisma.channel.delete({ where: { id: channelId } });
    await prisma.event.deleteMany({ where: { id: { in: createdEventIds } } });
    await prisma.$disconnect();
  });

  it('GET / returns every variant row with is_active, so an all-inactive reward is not a plain reward (#67)', async () => {
    const reward = await prisma.reward.create({
      data: {
        event_id: activeEventId,
        title: 'All Inactive Variants',
        type: 'DIGITAL',
        cost_cents: 100,
        is_active: true,
        variants: {
          create: [
            { options: '[]', options_key: 'a', sort_order: 0, is_active: false },
            { options: '[]', options_key: 'b', sort_order: 1, is_active: false },
          ],
        },
      },
    });

    const res = await request(createApp()).get('/api/rewards');

    expect(res.status).toBe(200);
    const row = res.body.find((r: any) => r.id === reward.id);
    expect(row.variants).toHaveLength(2);
    expect(row.variants.every((v: any) => v.is_active === false)).toBe(true);

    await prisma.reward.delete({ where: { id: reward.id } });
  });

  it('GET / returns only active rewards', async () => {
    const active = await prisma.reward.create({
      data: {
        event_id: activeEventId,
        title: 'Active Reward',
        type: 'DIGITAL',
        cost_cents: 100,
        is_active: true,
      },
    });
    const inactive = await prisma.reward.create({
      data: {
        event_id: activeEventId,
        title: 'Inactive Reward',
        type: 'DIGITAL',
        cost_cents: 100,
        is_active: false,
      },
    });

    const res = await request(createApp()).get('/api/rewards');

    expect(res.status).toBe(200);
    const ids = res.body.map((r: any) => r.id);
    expect(ids).toContain(active.id);
    expect(ids).not.toContain(inactive.id);

    await prisma.reward.deleteMany({ where: { id: { in: [active.id, inactive.id] } } });
  });

  it('GET / hides rows of an inactive event (#395)', async () => {
    const shown = await prisma.reward.create({
      data: {
        event_id: activeEventId,
        title: 'Active Event Reward',
        type: 'DIGITAL',
        cost_cents: 100,
        is_active: true,
      },
    });
    const hidden = await prisma.reward.create({
      data: {
        event_id: inactiveEventId,
        title: 'Inactive Event Reward',
        type: 'DIGITAL',
        cost_cents: 100,
        is_active: true,
      },
    });
    createdRewardIds.push(shown.id, hidden.id);

    const res = await request(createApp()).get('/api/rewards');

    expect(res.status).toBe(200);
    const ids = res.body.map((r: any) => r.id);
    expect(ids).toContain(shown.id);
    expect(ids).not.toContain(hidden.id);
  });

  it('POST /:id/claim refuses a non-active Event with 409 (#396)', async () => {
    const { donor, token } = await makeDonor(5000);
    const channel = await createTestChannel(prisma, { event_id: inactiveEventId });
    createdChannelIds.push(channel.id);
    const reward = await prisma.reward.create({
      data: {
        event_id: inactiveEventId,
        title: 'Inactive Event Claim',
        type: 'DIGITAL',
        cost_cents: 100,
      },
    });
    createdRewardIds.push(reward.id);

    const res = await request(createApp())
      .post(`/api/rewards/${reward.id}/claim`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channel.id });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Event is not active/);

    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('POST /:id/claim refuses an ended Event with 409 (#396)', async () => {
    const { donor, token } = await makeDonor(5000);
    const suffix = crypto.randomBytes(4).toString('hex');
    const event = await prisma.event.create({
      data: {
        name: `Rewards Ended ${suffix}`,
        slug: `rewards-ended-${suffix}`,
        is_active: false,
        ended_at: new Date(),
      },
    });
    createdEventIds.push(event.id);
    const channel = await createTestChannel(prisma, { event_id: event.id });
    createdChannelIds.push(channel.id);
    const reward = await prisma.reward.create({
      data: {
        event_id: event.id,
        title: 'Ended Event Claim',
        type: 'DIGITAL',
        cost_cents: 100,
      },
    });
    createdRewardIds.push(reward.id);

    const res = await request(createApp())
      .post(`/api/rewards/${reward.id}/claim`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channel.id });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Event is not active/);

    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('POST /:id/claim claims a reward', async () => {
    const { donor, token } = await makeDonor(5000);
    const reward = await prisma.reward.create({
      data: { event_id: DEFAULT_EVENT_ID, title: 'Claim Reward', type: 'DIGITAL', cost_cents: 500 },
    });

    const res = await request(createApp())
      .post(`/api/rewards/${reward.id}/claim`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channelId, claim_data: { name: 'Alice' } });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    await prisma.rewardClaim.deleteMany({ where: { donor_id: donor.id } });
    await prisma.reward.delete({ where: { id: reward.id } });
    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('POST /:id/claim rejects a blank claim answer on a labeled CUSTOM reward (#78)', async () => {
    const { donor, token } = await makeDonor(5000);
    const reward = await prisma.reward.create({
      data: {
        event_id: DEFAULT_EVENT_ID,
        title: 'Pick the Next Game',
        type: 'CUSTOM',
        custom_type_label: 'Your game pick',
        cost_cents: 500,
      },
    });
    try {
      const blank = await request(createApp())
        .post(`/api/rewards/${reward.id}/claim`)
        .set('Authorization', `Bearer ${token}`)
        .send({ channel_id: channelId, claim_data: { data: ' ' } });
      expect(blank.status).toBe(400);
      expect(blank.body.error).toBe('answer is required');
      expect(await prisma.rewardClaim.count({ where: { donor_id: donor.id } })).toBe(0);

      const answered = await request(createApp())
        .post(`/api/rewards/${reward.id}/claim`)
        .set('Authorization', `Bearer ${token}`)
        .send({ channel_id: channelId, claim_data: { data: 'Outer Wilds' } });
      expect(answered.status).toBe(200);
      expect(await prisma.rewardClaim.findMany({ where: { donor_id: donor.id } })).toMatchObject([
        { claim_data: '{"data":"Outer Wilds"}' },
      ]);
    } finally {
      await prisma.rewardClaim.deleteMany({ where: { donor_id: donor.id } });
      await prisma.reward.delete({ where: { id: reward.id } });
      await prisma.donor.delete({ where: { id: donor.id } });
    }
  });

  it('POST /:id/claim rejects physical rewards funded by Wallet credit without changing funds or stock', async () => {
    const { donor, token } = await makeDonor(5000);
    const reward = await prisma.reward.create({
      data: {
        event_id: DEFAULT_EVENT_ID,
        title: 'Physical reward',
        type: 'PHYSICAL',
        cost_cents: 1000,
        quantity_total: 2,
      },
    });
    try {
      const res = await request(createApp())
        .post(`/api/rewards/${reward.id}/claim`)
        .set('Authorization', `Bearer ${token}`)
        .send({ channel_id: channelId, claim_data: { name: 'Alice' } });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe(
        'Physical rewards require a cash-funded pledge through Stripe checkout',
      );
      expect(await prisma.donor.findUnique({ where: { id: donor.id } })).toMatchObject({
        balance_remaining: 5000,
      });
      expect(await prisma.rewardClaim.count({ where: { donor_id: donor.id } })).toBe(0);
      expect(await prisma.reward.findUnique({ where: { id: reward.id } })).toMatchObject({
        quantity_claimed: 0,
      });
    } finally {
      await prisma.rewardClaim.deleteMany({ where: { donor_id: donor.id } });
      await prisma.reward.delete({ where: { id: reward.id } });
      await prisma.donor.delete({ where: { id: donor.id } });
    }
  });

  it('POST /:id/claim returns 400 on insufficient balance', async () => {
    const { donor, token } = await makeDonor(0);
    const reward = await prisma.reward.create({
      data: {
        event_id: DEFAULT_EVENT_ID,
        title: 'Expensive Reward',
        type: 'DIGITAL',
        cost_cents: 500,
      },
    });

    const res = await request(createApp())
      .post(`/api/rewards/${reward.id}/claim`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channelId });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Insufficient balance');

    await prisma.reward.delete({ where: { id: reward.id } });
    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('POST /:id/claim with quantity claims multiple units in one call (#50)', async () => {
    const { donor, token } = await makeDonor(5000);
    const reward = await prisma.reward.create({
      data: {
        event_id: DEFAULT_EVENT_ID,
        title: 'Bulk Reward',
        type: 'DIGITAL',
        cost_cents: 500,
        quantity_total: 10,
      },
    });

    const res = await request(createApp())
      .post(`/api/rewards/${reward.id}/claim`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channelId, quantity: 3 });

    expect(res.status).toBe(200);

    const [claims, refreshedDonor, refreshedReward] = await Promise.all([
      prisma.rewardClaim.findMany({ where: { donor_id: donor.id } }),
      prisma.donor.findUnique({ where: { id: donor.id } }),
      prisma.reward.findUnique({ where: { id: reward.id } }),
    ]);
    expect(claims).toHaveLength(3);
    expect(refreshedDonor!.balance_remaining).toBe(5000 - 500 * 3);
    expect(refreshedReward!.quantity_claimed).toBe(3);

    await prisma.rewardClaim.deleteMany({ where: { donor_id: donor.id } });
    await prisma.reward.delete({ where: { id: reward.id } });
    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('POST /:id/claim rejects a quantity that would exceed remaining stock', async () => {
    const { donor, token } = await makeDonor(10000);
    const reward = await prisma.reward.create({
      data: {
        event_id: DEFAULT_EVENT_ID,
        title: 'Scarce Reward',
        type: 'DIGITAL',
        cost_cents: 500,
        quantity_total: 2,
      },
    });

    const res = await request(createApp())
      .post(`/api/rewards/${reward.id}/claim`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channelId, quantity: 3 });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Reward sold out');

    await prisma.reward.delete({ where: { id: reward.id } });
    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('gives a frozen donor the exact donorAuth treatment on GET / (#67/S8)', async () => {
    const token = crypto.randomBytes(16).toString('hex');
    const donor = await prisma.donor.create({
      data: {
        email: `frozen-${crypto.randomUUID()}@example.com`,
        magic_token: token,
        token_expires_at: new Date(Date.now() + 60_000),
        is_frozen: true,
      },
    });

    const catalog = await request(createApp())
      .get('/api/rewards')
      .set('Authorization', `Bearer ${token}`);
    const claim = await request(createApp())
      .post(`/api/rewards/${crypto.randomUUID()}/claim`)
      .set('Authorization', `Bearer ${token}`)
      .send({});

    // Same status and body as any other donor route: a frozen donor is never
    // a usable donor, and no per-account allowance may leak (S8).
    expect(catalog.status).toBe(403);
    expect(catalog.body).toEqual({ error: 'Account frozen' });
    expect(claim.status).toBe(catalog.status);
    expect(claim.body).toEqual(catalog.body);

    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('serves the anonymous catalog for an unknown token or stale session cookie', async () => {
    const reward = await prisma.reward.create({
      data: {
        event_id: activeEventId,
        title: 'Stale Credential Reward',
        type: 'DIGITAL',
        cost_cents: 100,
        is_active: true,
        max_per_account: 2,
      },
    });
    const bearer = await request(createApp())
      .get('/api/rewards')
      .set('Authorization', 'Bearer not-a-real-token');
    const cookie = await request(createApp())
      .get('/api/rewards')
      .set('Cookie', 'dono_session=rotated-away-token');

    for (const res of [bearer, cookie]) {
      expect(res.status).toBe(200);
      const row = res.body.find((r: { id: string }) => r.id === reward.id);
      expect(row.remaining_per_account).toBe(2);
    }
    await prisma.reward.delete({ where: { id: reward.id } });
  });

  it('serves the anonymous catalog for an expired token', async () => {
    const { donor, token } = await makeDonor(0);
    await prisma.donor.update({
      where: { id: donor.id },
      data: { token_expires_at: new Date(Date.now() - 60_000) },
    });
    const reward = await prisma.reward.create({
      data: {
        event_id: activeEventId,
        title: 'Expired Token Reward',
        type: 'DIGITAL',
        cost_cents: 100,
        is_active: true,
      },
    });

    const res = await request(createApp())
      .get('/api/rewards')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.some((r: { id: string }) => r.id === reward.id)).toBe(true);
    await prisma.reward.delete({ where: { id: reward.id } });
    await prisma.donor.delete({ where: { id: donor.id } });
  });
});
