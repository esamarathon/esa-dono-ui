import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import crypto from 'crypto';
import targetsRouter from '../../routes/targets.js';
import { DEFAULT_EVENT_ID, ensureDefaultEvent, createTestChannel } from '../helpers/fixtures.js';

beforeAll(async () => {
  await ensureDefaultEvent(prisma);
});

const prisma = createDatabaseClient();

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/targets', targetsRouter);
  return app;
}

async function makeDonor(balanceCents: number) {
  const token = crypto.randomBytes(16).toString('hex');
  const donor = await prisma.donor.create({
    data: {
      email: `target-${crypto.randomUUID()}@example.com`,
      balance_remaining: balanceCents,
      total_donated: balanceCents,
      magic_token: token,
      token_expires_at: new Date(Date.now() + 60_000),
    },
  });
  return { donor, token };
}

describe('Targets routes', () => {
  // Wallet spends target one Channel (ADR-0012); the fixtures are shared incentives of its Event.
  let channelId = '';
  // Event scoping (#395): visible catalog rows live on an active Event (the
  // default Event fixture is inactive). Tracked rows are deleted in the
  // afterAll, in FK order.
  let activeEventId = '';
  let inactiveEventId = '';
  const createdEventIds: string[] = [];
  const createdTargetIds: string[] = [];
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
          name: `Targets Scoping ${label} ${suffix}`,
          slug: `targets-scoping-${label.toLowerCase()}-${suffix}`,
          is_active,
        },
      });
      createdEventIds.push(event.id);
      if (is_active) activeEventId = event.id;
      else inactiveEventId = event.id;
    }
  });

  afterAll(async () => {
    await prisma.fundTarget.deleteMany({ where: { id: { in: createdTargetIds } } });
    await prisma.channel.deleteMany({ where: { id: { in: createdChannelIds } } });
    await prisma.channel.delete({ where: { id: channelId } });
    await prisma.event.deleteMany({ where: { id: { in: createdEventIds } } });
    await prisma.$disconnect();
  });

  it('GET / returns only active targets', async () => {
    const active = await prisma.fundTarget.create({
      data: {
        event_id: activeEventId,
        title: 'Active Target',
        target_cents: 1000,
        is_active: true,
      },
    });
    const inactive = await prisma.fundTarget.create({
      data: {
        event_id: activeEventId,
        title: 'Inactive Target',
        target_cents: 1000,
        is_active: false,
      },
    });

    const res = await request(createApp()).get('/api/targets');

    expect(res.status).toBe(200);
    const ids = res.body.map((g: any) => g.id);
    expect(ids).toContain(active.id);
    expect(ids).not.toContain(inactive.id);

    await prisma.fundTarget.deleteMany({ where: { id: { in: [active.id, inactive.id] } } });
  });

  it('GET / hides rows of an inactive event (#395)', async () => {
    const shown = await prisma.fundTarget.create({
      data: {
        event_id: activeEventId,
        title: 'Active Event Target',
        target_cents: 1000,
        is_active: true,
      },
    });
    const hidden = await prisma.fundTarget.create({
      data: {
        event_id: inactiveEventId,
        title: 'Inactive Event Target',
        target_cents: 1000,
        is_active: true,
      },
    });
    createdTargetIds.push(shown.id, hidden.id);

    const res = await request(createApp()).get('/api/targets');

    expect(res.status).toBe(200);
    const ids = res.body.map((g: any) => g.id);
    expect(ids).toContain(shown.id);
    expect(ids).not.toContain(hidden.id);
  });

  it('POST /:id/contribute refuses a non-active Event with 409 (#396)', async () => {
    const { donor, token } = await makeDonor(5000);
    const channel = await createTestChannel(prisma, { event_id: inactiveEventId });
    createdChannelIds.push(channel.id);
    const target = await prisma.fundTarget.create({
      data: {
        event_id: inactiveEventId,
        title: 'Inactive Event Target',
        target_cents: 1000,
        is_active: true,
      },
    });
    createdTargetIds.push(target.id);

    const res = await request(createApp())
      .post(`/api/targets/${target.id}/contribute`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channel.id, amount_cents: 100 });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Event is not active/);

    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('POST /:id/contribute refuses an ended Event with 409 (#396)', async () => {
    const { donor, token } = await makeDonor(5000);
    const suffix = crypto.randomBytes(4).toString('hex');
    const event = await prisma.event.create({
      data: {
        name: `Targets Ended ${suffix}`,
        slug: `targets-ended-${suffix}`,
        is_active: false,
        ended_at: new Date(),
      },
    });
    createdEventIds.push(event.id);
    const channel = await createTestChannel(prisma, { event_id: event.id });
    createdChannelIds.push(channel.id);
    const target = await prisma.fundTarget.create({
      data: {
        event_id: event.id,
        title: 'Ended Event Target',
        target_cents: 1000,
        is_active: true,
      },
    });
    createdTargetIds.push(target.id);

    const res = await request(createApp())
      .post(`/api/targets/${target.id}/contribute`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channel.id, amount_cents: 100 });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Event is not active/);

    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('POST /:id/contribute contributes toward a target', async () => {
    const { donor, token } = await makeDonor(5000);
    const target = await prisma.fundTarget.create({
      data: { event_id: DEFAULT_EVENT_ID, title: 'Contribute Target', target_cents: 1000 },
    });

    const res = await request(createApp())
      .post(`/api/targets/${target.id}/contribute`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channelId, amount_cents: 100 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, cost: 100 });

    await prisma.fundContribution.deleteMany({ where: { donor_id: donor.id } });
    await prisma.fundTarget.delete({ where: { id: target.id } });
    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('POST /:id/contribute places only the last cents a target still needs (#201)', async () => {
    const { donor, token } = await makeDonor(5000);
    const target = await prisma.fundTarget.create({
      data: {
        event_id: DEFAULT_EVENT_ID,
        title: 'Almost complete',
        target_cents: 1000,
        current_cents: 900,
      },
    });

    const res = await request(createApp())
      .post(`/api/targets/${target.id}/contribute`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channelId, amount_cents: 500 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, cost: 100 });
    expect(await prisma.fundTarget.findUnique({ where: { id: target.id } })).toMatchObject({
      current_cents: 1000,
      is_complete: true,
    });
    expect(await prisma.donor.findUnique({ where: { id: donor.id } })).toMatchObject({
      balance_remaining: 4900,
    });

    await prisma.fundContribution.deleteMany({ where: { donor_id: donor.id } });
    await prisma.fundTarget.delete({ where: { id: target.id } });
    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('POST /:id/contribute returns 400 on insufficient balance', async () => {
    const { donor, token } = await makeDonor(0);
    const target = await prisma.fundTarget.create({
      data: { event_id: DEFAULT_EVENT_ID, title: 'Expensive Target', target_cents: 1000 },
    });

    const res = await request(createApp())
      .post(`/api/targets/${target.id}/contribute`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channelId, amount_cents: 100 });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Insufficient balance');

    await prisma.fundTarget.delete({ where: { id: target.id } });
    await prisma.donor.delete({ where: { id: donor.id } });
  });
});
