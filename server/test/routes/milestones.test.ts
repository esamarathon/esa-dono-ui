import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import crypto from 'crypto';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import milestonesRouter from '../../routes/milestones.js';

/**
 * Public milestones (#499): active milestones of active Events, ordered by amount
 * then creation. An Event's milestones are never listed under its Channels.
 */

const prisma = createDatabaseClient();
const rand = () => crypto.randomUUID().replace(/-/g, '').slice(0, 8);

function createApp() {
  const app = express();
  app.use('/api/milestones', milestonesRouter);
  return app;
}
const get = (query: string) => request(createApp()).get(`/api/milestones${query}`);
const ids = (body: Array<{ id: string }>) => body.map((m) => m.id);

describe('GET /api/milestones (#499)', () => {
  const eventIds: string[] = [];
  let eventId = '';
  let channelId = '';
  let otherChannelId = '';
  let inactiveEventId = '';
  const m: Record<string, string> = {};

  async function makeEvent(is_active: boolean) {
    const event = await prisma.event.create({
      data: { name: `Public ms ${rand()}`, slug: `public-ms-${rand()}`, is_active },
    });
    eventIds.push(event.id);
    return event.id;
  }
  async function milestone(key: string, data: object) {
    m[key] = (
      await prisma.milestone.create({
        data: { title: key, amount_cents: 1000, event_id: eventId, ...data },
      })
    ).id;
  }

  beforeAll(async () => {
    eventId = await makeEvent(true);
    const channel = (n: string) =>
      prisma.channel.create({
        data: {
          name: `Public ms ${n} ${rand()}`,
          slug: `public-ms-${n}-${rand()}`,
          event_id: eventId,
        },
      });
    channelId = (await channel('a')).id;
    otherChannelId = (await channel('b')).id;
    await milestone('eventBig', { amount_cents: 500000 });
    await milestone('eventFirst', { amount_cents: 100000 });
    await milestone('eventSecond', { amount_cents: 100000 });
    await milestone('eventInactive', { amount_cents: 200000, is_active: false });
    await milestone('channelOwn', { amount_cents: 50000, channel_id: channelId });
    await milestone('otherChannel', { amount_cents: 50000, channel_id: otherChannelId });
    inactiveEventId = await makeEvent(false);
    await prisma.milestone.create({
      data: { title: 'hidden', amount_cents: 100, event_id: inactiveEventId },
    });
  });

  afterAll(async () => {
    await prisma.milestone.deleteMany({ where: { event_id: { in: eventIds } } });
    await prisma.channel.deleteMany({ where: { event_id: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.$disconnect();
  });

  it("lists the Event's own active milestones by amount, then creation", async () => {
    const res = await get(`?event=${eventId}`).expect(200);
    expect(ids(res.body)).toEqual([m.eventFirst, m.eventSecond, m.eventBig]);
    expect(res.body[2]).toMatchObject({
      id: m.eventBig,
      title: 'eventBig',
      amount_cents: 500000,
      is_active: true,
      event_id: eventId,
      channel_id: null,
    });
  });

  it("lists only a Channel's own milestones, never its Event's", async () => {
    const res = await get(`?event=${eventId}&channel=${channelId}`).expect(200);
    expect(ids(res.body)).toEqual([m.channelOwn]);
  });

  it('lists nothing for an inactive Event, or a Channel of another Event', async () => {
    expect((await get(`?event=${inactiveEventId}`).expect(200)).body).toEqual([]);
    expect((await get(`?event=${inactiveEventId}&channel=${channelId}`).expect(200)).body).toEqual(
      [],
    );
  });

  it('requires the event parameter', async () => {
    await get('').expect(400);
    await get(`?channel=${channelId}`).expect(400);
  });
});
