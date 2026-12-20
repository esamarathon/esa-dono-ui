import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import crypto from 'crypto';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import lookupRouter from '../../routes/lookup.js';

// Public HTTP wire seam, backed by the per-run migrated database.
const prisma = createDatabaseClient();

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/lookup', lookupRouter);
  return app;
}

const rand = () => crypto.randomUUID().replace(/-/g, '').slice(0, 8);

describe('Public stale-link Event resolver (#398)', () => {
  const createdEventIds: string[] = [];
  const createdChannelIds: string[] = [];
  const createdRewardIds: string[] = [];
  const createdPollIds: string[] = [];
  const createdTargetIds: string[] = [];
  const createdAuctionIds: string[] = [];

  // One active Event and one ended Event; every row below belongs to one of them.
  const activeEvent: { id: string; name: string; slug: string } = {
    id: '',
    name: '',
    slug: '',
  };
  const endedEvent: { id: string; name: string; slug: string } = { id: '', name: '', slug: '' };
  let activeChannelId = '';
  let endedChannelId = '';
  let rewardOwnId = '';
  let rewardSharedId = '';
  let rewardEndedId = '';
  let pollId = '';
  let targetId = '';
  let auctionId = '';

  beforeAll(async () => {
    const suffix = rand();

    const active = await prisma.event.create({
      data: { name: `Lookup Live ${suffix}`, slug: `lookup-live-${suffix}` },
    });
    Object.assign(activeEvent, active);
    createdEventIds.push(active.id);
    const activeChannel = await prisma.channel.create({
      data: {
        name: `Lookup Live Channel ${suffix}`,
        slug: `lookup-live-channel-${suffix}`,
        event_id: active.id,
      },
    });
    createdChannelIds.push(activeChannel.id);
    activeChannelId = activeChannel.id;
    await prisma.event.update({
      where: { id: active.id },
      data: { primary_channel_id: activeChannel.id, is_active: true },
    });

    const ended = await prisma.event.create({
      data: {
        name: `Lookup Past ${suffix}`,
        slug: `lookup-past-${suffix}`,
        is_active: false,
        ended_at: new Date(),
      },
    });
    Object.assign(endedEvent, ended);
    createdEventIds.push(ended.id);
    const endedChannel = await prisma.channel.create({
      data: {
        name: `Lookup Past Channel ${suffix}`,
        slug: `lookup-past-channel-${suffix}`,
        event_id: ended.id,
        is_active: false,
      },
    });
    createdChannelIds.push(endedChannel.id);
    endedChannelId = endedChannel.id;

    rewardOwnId = (
      await prisma.reward.create({
        data: {
          title: `Lookup reward own ${suffix}`,
          type: 'DIGITAL',
          cost_cents: 1000,
          channel_id: activeChannel.id,
          event_id: active.id,
        },
      })
    ).id;
    createdRewardIds.push(rewardOwnId);

    rewardSharedId = (
      await prisma.reward.create({
        data: {
          title: `Lookup reward shared ${suffix}`,
          type: 'DIGITAL',
          cost_cents: 2000,
          event_id: active.id,
        },
      })
    ).id;
    createdRewardIds.push(rewardSharedId);

    rewardEndedId = (
      await prisma.reward.create({
        data: {
          title: `Lookup reward ended ${suffix}`,
          type: 'DIGITAL',
          cost_cents: 3000,
          event_id: ended.id,
        },
      })
    ).id;
    createdRewardIds.push(rewardEndedId);

    pollId = (
      await prisma.poll.create({
        data: { title: `Lookup poll ${suffix}`, channel_id: activeChannel.id, event_id: active.id },
      })
    ).id;
    createdPollIds.push(pollId);

    targetId = (
      await prisma.fundTarget.create({
        data: { title: `Lookup target ${suffix}`, target_cents: 5000, event_id: active.id },
      })
    ).id;
    createdTargetIds.push(targetId);

    auctionId = (
      await prisma.auction.create({
        data: {
          title: `Lookup auction ${suffix}`,
          type: 'DIGITAL',
          starting_price_cents: 1000,
          min_increment_cents: 100,
          ends_at: new Date(Date.now() + 3600000),
          channel_id: activeChannel.id,
          event_id: active.id,
        },
      })
    ).id;
    createdAuctionIds.push(auctionId);
  });

  afterAll(async () => {
    // FK order: incentive rows first, then event primary pointers -> channels -> events.
    await prisma.reward.deleteMany({ where: { id: { in: createdRewardIds } } });
    await prisma.poll.deleteMany({ where: { id: { in: createdPollIds } } });
    await prisma.fundTarget.deleteMany({ where: { id: { in: createdTargetIds } } });
    await prisma.auction.deleteMany({ where: { id: { in: createdAuctionIds } } });
    await prisma.event.updateMany({
      where: { id: { in: createdEventIds } },
      data: { primary_channel_id: null },
    });
    await prisma.channel.deleteMany({ where: { id: { in: createdChannelIds } } });
    await prisma.event.deleteMany({ where: { id: { in: createdEventIds } } });
    await prisma.$disconnect();
  });

  it('resolves a Channel-bound reward to its owning Event, and nothing else', async () => {
    const res = await request(createApp()).get(`/api/lookup/reward/${rewardOwnId}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      kind: 'reward',
      id: rewardOwnId,
      event: {
        id: activeEvent.id,
        name: activeEvent.name,
        slug: activeEvent.slug,
        is_active: true,
      },
    });
  });

  it('resolves a shared incentive to its Event (ADR-0012)', async () => {
    const res = await request(createApp()).get(`/api/lookup/reward/${rewardSharedId}`);
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('reward');
    expect(res.body.event.id).toBe(activeEvent.id);
  });

  it('resolves a poll to its owning Event', async () => {
    const res = await request(createApp()).get(`/api/lookup/poll/${pollId}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      kind: 'poll',
      id: pollId,
      event: {
        id: activeEvent.id,
        name: activeEvent.name,
        slug: activeEvent.slug,
        is_active: true,
      },
    });
  });

  it('resolves a target to its owning Event', async () => {
    const res = await request(createApp()).get(`/api/lookup/target/${targetId}`);
    expect(res.status).toBe(200);
    expect(res.body.event.id).toBe(activeEvent.id);
    expect(res.body.kind).toBe('target');
  });

  it('resolves an auction to its owning Event', async () => {
    const res = await request(createApp()).get(`/api/lookup/auction/${auctionId}`);
    expect(res.status).toBe(200);
    expect(res.body.event.id).toBe(activeEvent.id);
    expect(res.body.kind).toBe('auction');
  });

  it('resolves a channel to its owning Event', async () => {
    const res = await request(createApp()).get(`/api/lookup/channel/${activeChannelId}`);
    expect(res.status).toBe(200);
    expect(res.body.event.id).toBe(activeEvent.id);
    expect(res.body.kind).toBe('channel');
  });

  it('resolves rows of an ended Event with is_active: false', async () => {
    const reward = await request(createApp()).get(`/api/lookup/reward/${rewardEndedId}`);
    expect(reward.status).toBe(200);
    expect(reward.body).toEqual({
      kind: 'reward',
      id: rewardEndedId,
      event: {
        id: endedEvent.id,
        name: endedEvent.name,
        slug: endedEvent.slug,
        is_active: false,
      },
    });

    const channel = await request(createApp()).get(`/api/lookup/channel/${endedChannelId}`);
    expect(channel.status).toBe(200);
    expect(channel.body.event.id).toBe(endedEvent.id);
    expect(channel.body.event.is_active).toBe(false);
  });

  it('returns 404 for an unknown id of every kind', async () => {
    for (const kind of ['reward', 'poll', 'target', 'auction', 'channel']) {
      const res = await request(createApp()).get(`/api/lookup/${kind}/${crypto.randomUUID()}`);
      expect(res.status, kind).toBe(404);
    }
  });

  it('returns 404 for an unknown kind', async () => {
    const res = await request(createApp()).get(`/api/lookup/donation/${crypto.randomUUID()}`);
    expect(res.status).toBe(404);
  });
});
