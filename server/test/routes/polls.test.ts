import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import crypto from 'crypto';
import pollsRouter from '../../routes/polls.js';
import { DEFAULT_EVENT_ID, ensureDefaultEvent, createTestChannel } from '../helpers/fixtures.js';

beforeAll(async () => {
  await ensureDefaultEvent(prisma);
});

const prisma = createDatabaseClient();

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/polls', pollsRouter);
  return app;
}

async function makeDonor(balanceCents: number) {
  const token = crypto.randomBytes(16).toString('hex');
  const donor = await prisma.donor.create({
    data: {
      email: `poll-${crypto.randomUUID()}@example.com`,
      balance_remaining: balanceCents,
      total_donated: balanceCents,
      magic_token: token,
      token_expires_at: new Date(Date.now() + 60_000),
    },
  });
  return { donor, token };
}

describe('Polls routes', () => {
  // Wallet spends target one Channel (ADR-0012); the fixtures are shared incentives of its Event.
  let channelId = '';
  // Event scoping (#395): visible catalog rows live on an active Event (the
  // default Event fixture is inactive). Tracked rows are deleted in the
  // afterAll, in FK order.
  let activeEventId = '';
  let inactiveEventId = '';
  const createdEventIds: string[] = [];
  const createdPollIds: string[] = [];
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
          name: `Polls Scoping ${label} ${suffix}`,
          slug: `polls-scoping-${label.toLowerCase()}-${suffix}`,
          is_active,
        },
      });
      createdEventIds.push(event.id);
      if (is_active) activeEventId = event.id;
      else inactiveEventId = event.id;
    }
  });

  afterAll(async () => {
    await prisma.poll.deleteMany({ where: { id: { in: createdPollIds } } });
    await prisma.channel.deleteMany({ where: { id: { in: createdChannelIds } } });
    await prisma.channel.delete({ where: { id: channelId } });
    await prisma.event.deleteMany({ where: { id: { in: createdEventIds } } });
    await prisma.$disconnect();
  });

  it('GET / returns only active polls', async () => {
    const active = await prisma.poll.create({
      data: { event_id: activeEventId, title: 'Active Poll', is_active: true },
    });
    const inactive = await prisma.poll.create({
      data: { event_id: activeEventId, title: 'Inactive Poll', is_active: false },
    });

    const res = await request(createApp()).get('/api/polls');

    expect(res.status).toBe(200);
    const ids = res.body.map((p: any) => p.id);
    expect(ids).toContain(active.id);
    expect(ids).not.toContain(inactive.id);

    await prisma.poll.deleteMany({ where: { id: { in: [active.id, inactive.id] } } });
  });

  it('GET / hides rows of an inactive event (#395)', async () => {
    const shown = await prisma.poll.create({
      data: { event_id: activeEventId, title: 'Active Event Poll', is_active: true },
    });
    const hidden = await prisma.poll.create({
      data: { event_id: inactiveEventId, title: 'Inactive Event Poll', is_active: true },
    });
    createdPollIds.push(shown.id, hidden.id);

    const res = await request(createApp()).get('/api/polls');

    expect(res.status).toBe(200);
    const ids = res.body.map((p: any) => p.id);
    expect(ids).toContain(shown.id);
    expect(ids).not.toContain(hidden.id);
  });

  it('POST /:id/vote refuses a non-active Event with 409 (#396)', async () => {
    const { donor, token } = await makeDonor(5000);
    const channel = await createTestChannel(prisma, { event_id: inactiveEventId });
    createdChannelIds.push(channel.id);
    const poll = await prisma.poll.create({
      data: { event_id: inactiveEventId, title: 'Inactive Event Vote', is_active: true },
    });
    createdPollIds.push(poll.id);

    const res = await request(createApp())
      .post(`/api/polls/${poll.id}/vote`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channel.id, poll_option_id: crypto.randomUUID(), amount_cents: 100 });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Event is not active/);

    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('POST /:id/vote refuses an ended Event with 409 (#396)', async () => {
    const { donor, token } = await makeDonor(5000);
    const suffix = crypto.randomBytes(4).toString('hex');
    const event = await prisma.event.create({
      data: {
        name: `Polls Ended Vote ${suffix}`,
        slug: `polls-ended-vote-${suffix}`,
        is_active: false,
        ended_at: new Date(),
      },
    });
    createdEventIds.push(event.id);
    const channel = await createTestChannel(prisma, { event_id: event.id });
    createdChannelIds.push(channel.id);
    const poll = await prisma.poll.create({
      data: { event_id: event.id, title: 'Ended Event Vote', is_active: true },
    });
    createdPollIds.push(poll.id);

    const res = await request(createApp())
      .post(`/api/polls/${poll.id}/vote`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channel.id, poll_option_id: crypto.randomUUID(), amount_cents: 100 });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Event is not active/);

    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('POST /:id/custom-entry refuses a non-active Event with 409 (#396)', async () => {
    const { donor, token } = await makeDonor(5000);
    const channel = await createTestChannel(prisma, { event_id: inactiveEventId });
    createdChannelIds.push(channel.id);
    const poll = await prisma.poll.create({
      data: { event_id: inactiveEventId, title: 'Inactive Event Write-in', is_active: true },
    });
    createdPollIds.push(poll.id);

    const res = await request(createApp())
      .post(`/api/polls/${poll.id}/custom-entry`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channel.id, label: 'Rando', amount_cents: 100 });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Event is not active/);

    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('POST /:id/custom-entry refuses an ended Event with 409 (#396)', async () => {
    const { donor, token } = await makeDonor(5000);
    const suffix = crypto.randomBytes(4).toString('hex');
    const event = await prisma.event.create({
      data: {
        name: `Polls Ended Write-in ${suffix}`,
        slug: `polls-ended-write-in-${suffix}`,
        is_active: false,
        ended_at: new Date(),
      },
    });
    createdEventIds.push(event.id);
    const channel = await createTestChannel(prisma, { event_id: event.id });
    createdChannelIds.push(channel.id);
    const poll = await prisma.poll.create({
      data: { event_id: event.id, title: 'Ended Event Write-in', is_active: true },
    });
    createdPollIds.push(poll.id);

    const res = await request(createApp())
      .post(`/api/polls/${poll.id}/custom-entry`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channel.id, label: 'Rando', amount_cents: 100 });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Event is not active/);

    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('GET / returns each option with its image_url', async () => {
    const poll = await prisma.poll.create({
      data: {
        event_id: activeEventId,
        title: 'Image Options Poll',
        options: { create: [{ label: 'Imaged', image_url: '/api/uploads/x.webp' }] },
      },
    });

    const res = await request(createApp()).get('/api/polls');

    expect(res.status).toBe(200);
    const row = res.body.find((p: any) => p.id === poll.id);
    expect(row.options[0].image_url).toBe('/api/uploads/x.webp');

    await prisma.pollOption.deleteMany({ where: { poll_id: poll.id } });
    await prisma.poll.delete({ where: { id: poll.id } });
  });

  it('POST /:id/vote votes on an option', async () => {
    const { donor, token } = await makeDonor(5000);
    const poll = await prisma.poll.create({
      data: { event_id: DEFAULT_EVENT_ID, title: 'Vote Poll', is_active: true },
    });
    const option = await prisma.pollOption.create({
      data: { poll_id: poll.id, label: 'Runner A', status: 'ACTIVE' },
    });

    const res = await request(createApp())
      .post(`/api/polls/${poll.id}/vote`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channelId, poll_option_id: option.id, amount_cents: 100 });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    await prisma.pollVote.deleteMany({ where: { donor_id: donor.id } });
    await prisma.pollOption.deleteMany({ where: { poll_id: poll.id } });
    await prisma.poll.delete({ where: { id: poll.id } });
    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('POST /:id/vote returns 400 on insufficient balance', async () => {
    const { donor, token } = await makeDonor(0);
    const poll = await prisma.poll.create({
      data: { event_id: DEFAULT_EVENT_ID, title: 'Poor Poll', is_active: true },
    });
    const option = await prisma.pollOption.create({
      data: { poll_id: poll.id, label: 'Runner A', status: 'ACTIVE' },
    });

    const res = await request(createApp())
      .post(`/api/polls/${poll.id}/vote`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channelId, poll_option_id: option.id, amount_cents: 100 });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Insufficient balance');

    await prisma.pollOption.deleteMany({ where: { poll_id: poll.id } });
    await prisma.poll.delete({ where: { id: poll.id } });
    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('POST /:id/custom-entry proposes a funded write-in', async () => {
    const { donor, token } = await makeDonor(5000);
    const poll = await prisma.poll.create({
      data: {
        event_id: DEFAULT_EVENT_ID,
        title: 'Writein Poll',
        is_active: true,
        allow_custom_entries: true,
      },
    });

    const res = await request(createApp())
      .post(`/api/polls/${poll.id}/custom-entry`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channelId, label: 'My idea', amount_cents: 100 });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.entry.label).toBe('My idea');
    expect(res.body.pending_approval).toBe(false);

    await prisma.pollVote.deleteMany({ where: { donor_id: donor.id } });
    await prisma.pollCustomEntry.deleteMany({ where: { donor_id: donor.id } });
    await prisma.pollOption.deleteMany({ where: { poll_id: poll.id } });
    await prisma.poll.delete({ where: { id: poll.id } });
    await prisma.donor.delete({ where: { id: donor.id } });
  });

  it('POST /:id/custom-entry rejects a blocked word', async () => {
    const { donor, token } = await makeDonor(5000);
    const poll = await prisma.poll.create({
      data: {
        event_id: DEFAULT_EVENT_ID,
        title: 'Blocked Poll',
        is_active: true,
        allow_custom_entries: true,
      },
    });
    const blocked = await prisma.blockedWord.create({ data: { word: 'spamword' } });

    const res = await request(createApp())
      .post(`/api/polls/${poll.id}/custom-entry`)
      .set('Authorization', `Bearer ${token}`)
      .send({ channel_id: channelId, label: 'spamword', amount_cents: 100 });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('blocked word');

    await prisma.blockedWord.delete({ where: { id: blocked.id } });
    await prisma.poll.delete({ where: { id: poll.id } });
    await prisma.donor.delete({ where: { id: donor.id } });
  });
});
