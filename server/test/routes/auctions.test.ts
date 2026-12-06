import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import crypto from 'crypto';
import auctionsRouter from '../../routes/auctions.js';
import { invalidateFlagCache } from '../../services/featureFlags.js';
import { DEFAULT_EVENT_ID, ensureDefaultEvent } from '../helpers/fixtures.js';

beforeAll(async () => {
  await ensureDefaultEvent(prisma);
});

const prisma = createDatabaseClient();

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/auctions', auctionsRouter);
  return app;
}

async function makeDonor(opts: { verified?: boolean; hasDonation?: boolean } = {}) {
  const token = crypto.randomBytes(16).toString('hex');
  const donor = await prisma.donor.create({
    data: {
      email: `auction-route-${crypto.randomUUID()}@example.com`,
      email_verified: opts.verified ?? true,
      magic_token: token,
      token_expires_at: new Date(Date.now() + 60_000),
    },
  });
  if (opts.hasDonation ?? true) {
    await prisma.donation.create({
      data: { external_id: `don-${donor.id}`, donor_id: donor.id, amount_cents: 5000 },
    });
  }
  return { donor, token };
}

async function makeAuction(overrides: Record<string, unknown> = {}) {
  return prisma.auction.create({
    data: {
      event_id: DEFAULT_EVENT_ID,
      title: 'Signed Guitar',
      type: 'DIGITAL',
      starting_price_cents: 1000,
      min_increment_cents: 100,
      ends_at: new Date(Date.now() + 60_000),
      ...overrides,
    },
  });
}

async function cleanupAuction(auctionId: string) {
  await prisma.bid.deleteMany({ where: { auction_id: auctionId } });
  await prisma.auction.delete({ where: { id: auctionId } });
}

async function cleanupDonor(donorId: string) {
  await prisma.donation.deleteMany({ where: { donor_id: donorId } });
  await prisma.donor.delete({ where: { id: donorId } });
}

describe('Auctions routes', () => {
  // Event scoping (#395): visible list rows live on an active Event (the
  // default Event fixture is inactive). Tracked rows are deleted in the
  // afterAll, in FK order (bids before auctions before events).
  let activeEventId = '';
  let inactiveEventId = '';
  const createdEventIds: string[] = [];
  const createdAuctionIds: string[] = [];

  beforeAll(async () => {
    await prisma.featureFlag.upsert({
      where: { name: 'auctions' },
      create: { name: 'auctions', is_enabled: true },
      update: { is_enabled: true },
    });
    invalidateFlagCache();
    for (const [label, is_active] of [
      ['Active', true],
      ['Inactive', false],
    ] as const) {
      const suffix = crypto.randomBytes(4).toString('hex');
      const event = await prisma.event.create({
        data: {
          name: `Auctions Scoping ${label} ${suffix}`,
          slug: `auctions-scoping-${label.toLowerCase()}-${suffix}`,
          is_active,
        },
      });
      createdEventIds.push(event.id);
      if (is_active) activeEventId = event.id;
      else inactiveEventId = event.id;
    }
  });

  afterAll(async () => {
    await prisma.bid.deleteMany({ where: { auction_id: { in: createdAuctionIds } } });
    await prisma.auction.deleteMany({ where: { id: { in: createdAuctionIds } } });
    await prisma.event.deleteMany({ where: { id: { in: createdEventIds } } });
    await prisma.$disconnect();
  });

  it('GET / returns only active auctions with a computed min_next_bid_cents', async () => {
    const active = await makeAuction({ is_active: true, event_id: activeEventId });
    const inactive = await makeAuction({ is_active: false, event_id: activeEventId });

    const res = await request(createApp()).get('/api/auctions');

    expect(res.status).toBe(200);
    const ids = res.body.map((a: { id: string }) => a.id);
    expect(ids).toContain(active.id);
    expect(ids).not.toContain(inactive.id);
    const found = res.body.find((a: { id: string }) => a.id === active.id);
    expect(found.min_next_bid_cents).toBe(1000);

    await cleanupAuction(active.id);
    await cleanupAuction(inactive.id);
  });

  it('GET / hides auctions of an inactive event (#395)', async () => {
    const shown = await makeAuction({ is_active: true, event_id: activeEventId });
    const hidden = await makeAuction({ is_active: true, event_id: inactiveEventId });
    createdAuctionIds.push(shown.id, hidden.id);

    const res = await request(createApp()).get('/api/auctions');

    expect(res.status).toBe(200);
    const ids = res.body.map((a: { id: string }) => a.id);
    expect(ids).toContain(shown.id);
    expect(ids).not.toContain(hidden.id);
  });

  it('POST /:id/bid refuses a non-active Event with 409 (#396)', async () => {
    const { donor, token } = await makeDonor();
    const auction = await makeAuction({ is_active: true, event_id: inactiveEventId });
    createdAuctionIds.push(auction.id);

    const res = await request(createApp())
      .post(`/api/auctions/${auction.id}/bid`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount_cents: 1000 });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Event is not active/);

    await cleanupDonor(donor.id);
  });

  it('POST /:id/bid refuses an ended Event with 409 (#396)', async () => {
    const { donor, token } = await makeDonor();
    const suffix = crypto.randomBytes(4).toString('hex');
    const event = await prisma.event.create({
      data: {
        name: `Auctions Ended ${suffix}`,
        slug: `auctions-ended-${suffix}`,
        is_active: false,
        ended_at: new Date(),
      },
    });
    createdEventIds.push(event.id);
    const auction = await makeAuction({ is_active: true, event_id: event.id });
    createdAuctionIds.push(auction.id);

    const res = await request(createApp())
      .post(`/api/auctions/${auction.id}/bid`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount_cents: 1000 });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Event is not active/);

    await cleanupDonor(donor.id);
  });

  it('GET /:id returns auction detail with bid history', async () => {
    const auction = await makeAuction();

    const res = await request(createApp()).get(`/api/auctions/${auction.id}`);

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(auction.id);
    expect(res.body.bids).toEqual([]);

    await cleanupAuction(auction.id);
  });

  it('GET /:id returns 404 for an unknown auction', async () => {
    const res = await request(createApp()).get('/api/auctions/does-not-exist');
    expect(res.status).toBe(404);
  });

  it('POST /:id/bid places a valid bid', async () => {
    const { donor, token } = await makeDonor();
    const auction = await makeAuction();

    const res = await request(createApp())
      .post(`/api/auctions/${auction.id}/bid`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount_cents: 1000 });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    await cleanupAuction(auction.id);
    await cleanupDonor(donor.id);
  });

  it('POST /:id/bid rejects a donor without a prior donation', async () => {
    const { donor, token } = await makeDonor({ hasDonation: false });
    const auction = await makeAuction();

    const res = await request(createApp())
      .post(`/api/auctions/${auction.id}/bid`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount_cents: 1000 });

    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/prior completed donation/);

    await cleanupAuction(auction.id);
    await cleanupDonor(donor.id);
  });

  it('POST /:id/bid returns 401 without a donor token', async () => {
    const auction = await makeAuction();

    const res = await request(createApp())
      .post(`/api/auctions/${auction.id}/bid`)
      .send({ amount_cents: 1000 });

    expect(res.status).toBe(401);

    await cleanupAuction(auction.id);
  });

  it('GET / flags is_current_highest_bidder for the logged-in high bidder', async () => {
    const { donor, token } = await makeDonor();
    const auction = await makeAuction({
      current_bidder_id: donor.id,
      current_bid_cents: 1000,
      event_id: activeEventId,
    });

    const res = await request(createApp())
      .get('/api/auctions')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const found = res.body.find((a: { id: string }) => a.id === auction.id);
    expect(found.is_current_highest_bidder).toBe(true);

    // Anonymous requests get false.
    const anon = await request(createApp()).get('/api/auctions');
    const anonFound = anon.body.find((a: { id: string }) => a.id === auction.id);
    expect(anonFound.is_current_highest_bidder).toBe(false);

    await cleanupAuction(auction.id);
    await cleanupDonor(donor.id);
  });

  it('GET / does not flag a non-bidder as highest bidder', async () => {
    const { donor, token } = await makeDonor();
    const other = await makeDonor();
    const auction = await makeAuction({
      current_bidder_id: other.donor.id,
      current_bid_cents: 1000,
      event_id: activeEventId,
    });

    const res = await request(createApp())
      .get('/api/auctions')
      .set('Authorization', `Bearer ${token}`);

    const found = res.body.find((a: { id: string }) => a.id === auction.id);
    expect(found.is_current_highest_bidder).toBe(false);

    await cleanupAuction(auction.id);
    await cleanupDonor(donor.id);
    await cleanupDonor(other.donor.id);
  });

  describe('with the auctions flag off (#94)', () => {
    beforeAll(async () => {
      await prisma.featureFlag.update({ where: { name: 'auctions' }, data: { is_enabled: false } });
      invalidateFlagCache();
    });

    afterAll(async () => {
      await prisma.featureFlag.update({ where: { name: 'auctions' }, data: { is_enabled: true } });
      invalidateFlagCache();
    });

    it('GET / returns 404, indistinguishable from a missing route', async () => {
      const res = await request(createApp()).get('/api/auctions');
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'Not found' });
    });

    it('GET /:id returns 404', async () => {
      const res = await request(createApp()).get('/api/auctions/whatever');
      expect(res.status).toBe(404);
    });

    it('POST /:id/bid returns 404 before auth even runs', async () => {
      const res = await request(createApp())
        .post('/api/auctions/whatever/bid')
        .send({ amount_cents: 1000 });
      expect(res.status).toBe(404);
    });
  });
});
