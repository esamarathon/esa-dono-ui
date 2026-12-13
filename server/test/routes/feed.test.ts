import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import crypto from 'crypto';
import type { Channel, Donor } from '@prisma/client';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import feedRouter from '../../routes/feed.js';
import {
  buildDonationUpdatedPayload,
  emitTiltifyMessage,
  emitWebhookMessage,
} from '../../services/webhooks/delivery.js';
import { buildTiltifyDonation } from '../../services/webhooks/tiltifyPayload.js';
import { readDonationAccountingTx } from '../../services/poolAccounting.js';
import { createTestChannel } from '../helpers/fixtures.js';

/**
 * The Donation feed (#118): catch-up reads for webhook consumers. Each test
 * scans its own year, so tests never see each other's donations.
 */

const prisma = createDatabaseClient();
const FEED_KEY = 'feed-key-for-tests';

const app = () => {
  const a = express();
  a.use(express.json());
  a.use('/api/feed', feedRouter);
  return a;
};
const auth = { Authorization: `Bearer key_feed_${FEED_KEY}` };
const at = (year: number, month = 1, day = 1) => new Date(Date.UTC(year, month - 1, day));
const since = (year: number) => `since=${at(year).toISOString()}`;

let channel: Channel;
let donor: Donor;
const donationIds: string[] = [];
const destinationIds: string[] = [];

async function makeDonation(
  year: number,
  overrides: Record<string, unknown> = {},
  day = 2,
): Promise<Awaited<ReturnType<typeof prisma.donation.create>>> {
  const donation = await prisma.donation.create({
    data: {
      external_id: `feed-ext-${crypto.randomUUID()}`,
      donor_id: donor.id,
      amount_cents: 1000,
      donor_name: 'Feed Donor',
      comment: 'Feed comment',
      channel_id: channel.id,
      event_id: channel.event_id,
      created_at: at(year, 1, day),
      ...overrides,
    },
  });
  donationIds.push(donation.id);
  return donation;
}

async function page(query: string) {
  const res = await request(app()).get(`/api/feed/donations?${query}`).set(auth);
  expect(res.status).toBe(200);
  return res.body as {
    items: Array<{ routing_key: string | null; payload: Record<string, any> }>;
    next_cursor: string;
    has_more: boolean;
    server_time: string;
  };
}

beforeAll(async () => {
  process.env.FEED_API_KEY = FEED_KEY;
  donor = await prisma.donor.create({
    data: { email: `feed-${crypto.randomUUID()}@example.test`, email_verified: true },
  });
  channel = await createTestChannel(prisma);
});

afterAll(async () => {
  await prisma.webhookDelivery.deleteMany({ where: { destination_id: { in: destinationIds } } });
  await prisma.webhookDestinationSeq.deleteMany({
    where: { destination_id: { in: destinationIds } },
  });
  await prisma.webhookDestination.deleteMany({ where: { id: { in: destinationIds } } });
  await prisma.donation.deleteMany({ where: { id: { in: donationIds } } });
  await prisma.donor.delete({ where: { id: donor.id } });
  await prisma.$disconnect();
});

describe('Donation feed — access', () => {
  it('is disabled (404) when FEED_API_KEY is unset', async () => {
    const saved = process.env.FEED_API_KEY;
    delete process.env.FEED_API_KEY;
    try {
      const res = await request(app())
        .get(`/api/feed/donations?${since(2031)}`)
        .set(auth);
      expect(res.status).toBe(404);
    } finally {
      process.env.FEED_API_KEY = saved;
    }
  });

  it('rejects a missing key and a wrong key', async () => {
    const anonymous = await request(app()).get(`/api/feed/donations?${since(2031)}`);
    expect(anonymous.status).toBe(401);
    const wrong = await request(app())
      .get(`/api/feed/donations?${since(2031)}`)
      .set({ Authorization: 'Bearer key_feed_nope' });
    expect(wrong.status).toBe(401);
  });

  it('rejects the admin key: the feed has its own read-only credential (#118)', async () => {
    const res = await request(app())
      .get(`/api/feed/donations?${since(2031)}`)
      .set({ Authorization: `Bearer key_admin_${FEED_KEY}` });
    expect(res.status).toBe(401);
  });
});

describe('Donation feed — parameters', () => {
  const bad = async (query: string) => {
    const res = await request(app()).get(`/api/feed/donations?${query}`).set(auth);
    expect(res.status, query).toBe(400);
  };

  it('requires since on a first call, so no window is silently chosen', async () => {
    await bad('');
  });

  it('rejects an unknown format', async () => await bad('format=tiltify2'));
  it('rejects a limit outside 1-500 or a non-integer', async () => {
    await bad(`${since(2031)}&limit=0`);
    await bad(`${since(2031)}&limit=501`);
    await bad(`${since(2031)}&limit=abc`);
  });
  it('rejects a malformed since', async () => await bad('since=yesterday'));
  it('rejects a cursor this endpoint did not issue', async () => await bad('cursor=not-a-cursor'));
});

describe('Donation feed — items', () => {
  it('returns current state as a state statement with the Donation id and creation time', async () => {
    const donation = await makeDonation(2031);
    const body = await page(`${since(2031)}`);
    expect(body.items).toHaveLength(1);
    const item = body.items[0]!;
    expect(item.routing_key).toBeNull();
    expect(item.payload).toMatchObject({
      id: donation.id,
      type: 'donation.updated',
      created_at: at(2031, 1, 2).toISOString(),
    });
    expect(item.payload.data).toMatchObject({ donation_id: donation.id });
    expect(typeof body.server_time).toBe('string');
    expect(body.has_more).toBe(false);
  });

  it('never returns donor email', async () => {
    const body = await page(`${since(2031)}&limit=500`);
    expect(JSON.stringify(body)).not.toContain('email');
    expect(JSON.stringify(body)).not.toContain(donor.email);
  });

  it('skips an unassigned donation, as the queue skips it', async () => {
    await makeDonation(2032, { channel_id: null, event_id: null });
    const assigned = await makeDonation(2032);
    const body = await page(`${since(2032)}`);
    expect(body.items.map((item) => item.payload.id)).toEqual([assigned.id]);
  });

  it('hides, unhides and hides again under one entity id (#118)', async () => {
    const donation = await makeDonation(2033);
    const ids: string[] = [];
    const states: boolean[] = [];
    for (const hidden of [true, false, true]) {
      await prisma.donation.update({
        where: { id: donation.id },
        data: { hidden_from_overlay: hidden },
      });
      const body = await page(`${since(2033)}`);
      const item = body.items[0]!;
      ids.push(item.payload.id);
      states.push(item.payload.data.hidden_from_overlay);
    }
    expect(ids).toEqual([donation.id, donation.id, donation.id]);
    expect(states).toEqual([true, false, true]);
  });

  it('anonymises a hidden donation', async () => {
    const donation = await makeDonation(2033, { hidden_from_overlay: true }, 3);
    const body = await page(`${since(2033)}&limit=500`);
    const item = body.items.find((i) => i.payload.id === donation.id);
    expect(item?.payload.data).toMatchObject({
      donor_name: null,
      donor_comment: null,
      hidden_from_overlay: true,
    });
  });

  it('pages without skipping or repeating when donations arrive mid-scan', async () => {
    const a = await makeDonation(2034, {}, 2);
    const b = await makeDonation(2034, {}, 3);
    const c = await makeDonation(2034, {}, 5);
    const first = await page(`${since(2034)}&limit=2`);
    expect(first.items.map((i) => i.payload.id)).toEqual([a.id, b.id]);
    expect(first.has_more).toBe(true);

    // Two donations land while the caller holds the cursor: one before it
    // (never re-sent), one after it (delivered, not skipped).
    const behind = await makeDonation(2034, {}, 1);
    const ahead = await makeDonation(2034, {}, 4);
    const second = await page(`cursor=${first.next_cursor}&limit=2`);
    expect(second.items.map((i) => i.payload.id)).toEqual([ahead.id, c.id]);
    const third = await page(`cursor=${second.next_cursor}&limit=2`);
    expect(third.items).toEqual([]);
    expect(third.has_more).toBe(false);
    expect(third.next_cursor).toBe(second.next_cursor);

    const all = new Set([a.id, b.id, c.id, ahead.id]);
    expect(all.has(behind.id)).toBe(false);
  });
});

describe('Donation feed — the body is the queued body', () => {
  async function destination(format: 'NATIVE' | 'TILTIFY', types: string[]) {
    const destination = await prisma.webhookDestination.create({
      data: {
        url: 'http://127.0.0.1:1/hook',
        secret: 's',
        payload_format: format,
        event_types: JSON.stringify(types),
        destination_type: 'RABBITMQ',
        amqp_url: 'amqp://127.0.0.1:1',
      },
    });
    destinationIds.push(destination.id);
    return destination;
  }

  it('a Tiltify feed item is byte-identical to the queued body', async () => {
    const target = await destination('TILTIFY', []);
    const donation = await makeDonation(2035);
    const message = await buildTiltifyDonation(prisma, donation.id);
    expect(message).not.toBeNull();
    await prisma.$transaction(async (tx) => {
      await emitTiltifyMessage(tx, [target.id], message!);
    });
    const row = await prisma.webhookDelivery.findFirst({ where: { destination_id: target.id } });
    expect(row).not.toBeNull();

    const body = await page(`format=tiltify&${since(2035)}`);
    const item = body.items.find((i) => i.payload.id === donation.id);
    expect(JSON.stringify(item?.payload)).toBe(row!.payload);
    expect(item?.routing_key).toBe(row!.routing_key);
    // The occurrence id and the entity id are different ids (ADR-0013).
    expect(row!.message_id).not.toBe(donation.id);
  });

  it('a native feed item is byte-identical to the queued body', async () => {
    const target = await destination('NATIVE', ['donation.updated']);
    const donation = await makeDonation(2036);
    const { allocations } = await readDonationAccountingTx(prisma, donation.id);
    await prisma.$transaction(async (tx) => {
      await emitWebhookMessage(tx, 'donation.updated', () =>
        buildDonationUpdatedPayload(donation, allocations),
      );
    });
    const row = await prisma.webhookDelivery.findFirst({ where: { destination_id: target.id } });
    expect(row).not.toBeNull();

    const body = await page(since(2036));
    const item = body.items.find((i) => i.payload.id === donation.id);
    expect(JSON.stringify(item?.payload)).toBe(row!.payload);
    expect(row!.message_id).not.toBe(donation.id);
  });
});
