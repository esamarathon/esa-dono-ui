import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import crypto from 'crypto';
import { readFileSync } from 'fs';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import tiltifyRouter from '../../routes/tiltify.js';
import {
  buildTiltifyDonation,
  buildTiltifyTotals,
} from '../../services/webhooks/tiltifyPayload.js';

/**
 * Tiltify compatibility reproduces the bridge's output (ADR-0014): every route and
 * message has exactly the fields ESATiltifyBridge returns, with the same JSON types.
 *
 * Fixtures in `test/fixtures/tiltify-bridge/`, recorded on 2026-12-18 from a test team
 * campaign with two streams. Names, slugs, descriptions and user and team ids were
 * replaced; field names, types and amount formats are as returned. `donation.json` was
 * not recorded: it lists the fields of the bridge's `DonationUpdateData` (Kollekt's
 * `TiltifyDonation`) with example values. Targets are not covered: no campaign checked
 * had any.
 *
 * `milestones.json` is the team campaign's `campaign/{id}/milestones`, kept as returned
 * (a milestone has no name, slug or user id to replace). The team's milestone was listed
 * under neither stream, and a stream's own milestone was not listed under the team.
 */

const prisma = createDatabaseClient();
const rand = () => crypto.randomUUID().slice(0, 8);
const fixture = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../fixtures/tiltify-bridge/${name}.json`, import.meta.url), 'utf8'),
  ) as Record<string, unknown> | Array<Record<string, unknown>>;
const one = (name: string) => {
  const value = fixture(name);
  return Array.isArray(value) ? value[0] : value;
};

/** Our additions to the donation message; consumers that do not know them ignore them. */
const DONATION_EXTENSIONS = ['poll_votes', 'target_contributions', 'value_cents'];

/**
 * Same keys at every level, and the same JSON type wherever both sides are non-null.
 * A null on either side means "none" and is accepted (ADR-0014). Arrays compare their
 * first items.
 */
function expectSameShape(ours: unknown, bridge: unknown, path = '$', extensions: string[] = []) {
  if (ours === null || bridge === null) return;
  if (Array.isArray(bridge)) {
    expect(Array.isArray(ours), `${path} is an array`).toBe(true);
    const [a] = ours as unknown[];
    const [b] = bridge;
    if (a !== undefined && b !== undefined) expectSameShape(a, b, `${path}[0]`, extensions);
    return;
  }
  if (typeof bridge === 'object') {
    expect(typeof ours, `${path} is an object`).toBe('object');
    const theirs = bridge as Record<string, unknown>;
    const mine = ours as Record<string, unknown>;
    const keys = Object.keys(mine).filter((k) => !extensions.includes(k));
    expect(keys.sort(), `${path} keys`).toEqual(Object.keys(theirs).sort());
    for (const key of Object.keys(theirs))
      expectSameShape(mine[key], theirs[key], `${path}.${key}`, extensions);
    return;
  }
  expect(typeof ours, `${path} type`).toBe(typeof bridge);
}

const get = (path: string) => {
  const app = express();
  app.use('/api/tiltify', tiltifyRouter);
  return request(app).get(`/api/tiltify${path}`);
};

describe('Tiltify compatibility matches the bridge (ADR-0014)', () => {
  let eventId = '';
  let channelId = '';
  let donorId = '';
  let donationId = '';
  let pollId = '';

  beforeAll(async () => {
    const event = await prisma.event.create({
      data: { name: 'Bridge Event', slug: `bridge-event-${rand()}`, is_active: true },
    });
    eventId = event.id;
    const channel = await prisma.channel.create({
      data: { name: `Bridge ${rand()}`, slug: `bridge-${rand()}`, event_id: eventId },
    });
    channelId = channel.id;
    await prisma.fundTarget.create({
      data: { event_id: eventId, channel_id: channelId, title: 'Target', target_cents: 10000 },
    });
    await prisma.milestone.createMany({
      data: [
        { event_id: eventId, title: 'do a flip', amount_cents: 50_000_000 },
        { event_id: eventId, title: 'retired', amount_cents: 100_000_000, is_active: false },
      ],
    });
    const reward = await prisma.reward.create({
      data: {
        event_id: eventId,
        title: 'Shirt',
        type: 'PHYSICAL',
        cost_cents: 5000,
        quantity_total: 50,
        image_url: '/api/uploads/shirt.webp',
      },
    });
    const poll = await prisma.poll.create({
      data: {
        event_id: eventId,
        title: 'This or that',
        options: { create: [{ label: 'This' }, { label: 'That' }] },
      },
      include: { options: true },
    });
    pollId = poll.id;
    const donor = await prisma.donor.create({
      data: { email: `bridge-${rand()}@example.com` },
    });
    donorId = donor.id;
    const donation = await prisma.donation.create({
      data: {
        donor_id: donorId,
        external_id: crypto.randomUUID(),
        amount_cents: 1234,
        status: 'COMPLETED',
        donor_name: 'Donor',
        comment: 'Good luck!',
        channel_id: channelId,
        event_id: eventId,
      },
    });
    donationId = donation.id;
    await prisma.rewardClaim.create({
      data: { reward_id: reward.id, donor_id: donorId, donation_id: donationId },
    });
    await prisma.pollVote.create({
      data: {
        poll_id: poll.id,
        poll_option_id: poll.options[0]!.id,
        donor_id: donorId,
        donation_id: donationId,
        amount_cents: 1234,
      },
    });
  });

  afterAll(async () => {
    await prisma.pollVote.deleteMany({ where: { donation_id: donationId } });
    await prisma.rewardClaim.deleteMany({ where: { donation_id: donationId } });
    await prisma.donation.deleteMany({ where: { id: donationId } });
    await prisma.donor.deleteMany({ where: { id: donorId } });
    await prisma.poll.deleteMany({ where: { event_id: eventId } });
    await prisma.reward.deleteMany({ where: { event_id: eventId } });
    await prisma.fundTarget.deleteMany({ where: { event_id: eventId } });
    await prisma.milestone.deleteMany({ where: { event_id: eventId } });
    await prisma.channel.deleteMany({ where: { event_id: eventId } });
    await prisma.event.deleteMany({ where: { id: eventId } });
    await prisma.$disconnect();
  });

  it('campaigns/{id}: a Channel is a stream, an Event a team campaign', async () => {
    const stream = (await get(`/campaigns/${channelId}`).expect(200)).body;
    const team = (await get(`/campaigns/${eventId}`).expect(200)).body;
    expectSameShape(stream, one('stream-campaign'));
    expectSameShape(team, one('team-campaign'));
    expect(stream).toMatchObject({ team_id: null, team_campaign_id: eventId });
    expect(team.team_id).toBeNull();
    expect(stream.goal).toEqual({ currency: 'USD', value: '100' });
  });

  it('rewards, polls and polls/{poll_id}', async () => {
    const rewards = (await get(`/campaign/${channelId}/rewards`).expect(200)).body;
    const polls = (await get(`/campaign/${channelId}/polls`).expect(200)).body;
    const poll = (await get(`/campaign/${channelId}/polls/${pollId}`).expect(200)).body;
    expectSameShape(rewards, fixture('rewards'));
    expectSameShape(polls, fixture('polls'));
    expectSameShape(poll, one('poll'));
    // Tiltify writes an entered amount without trailing zeros and a raised one with 2.
    expect(rewards[0].amount.value).toBe('50');
    expect(fixture('rewards')).toContainEqual(
      expect.objectContaining({ amount: { currency: 'USD', value: '12.5' } }),
    );
    expect(polls[0].amount_raised.value).toMatch(/^\d+\.\d{2}$/);
  });

  it('milestones: an Event lists its own, a Channel does not repeat them', async () => {
    const team = (await get(`/campaign/${eventId}/milestones`).expect(200)).body;
    const stream = (await get(`/campaign/${channelId}/milestones`).expect(200)).body;
    expectSameShape(team, fixture('milestones'));
    // An entered amount, without trailing zeros, like the recorded "500000".
    expect(team[0]).toMatchObject({ active: true, amount: { currency: 'USD', value: '500000' } });
    expect(fixture('milestones')).toContainEqual(
      expect.objectContaining({ amount: { currency: 'USD', value: '500000' } }),
    );
    // Unverified: the recording had no inactive milestone, so whether the bridge lists
    // inactive ones is not known. We list them with `active: false`.
    expect(team[1]).toMatchObject({ active: false, amount: { value: '1000000' } });
    expect(stream).toEqual([]);
  });

  it('the donation message', async () => {
    const message = await buildTiltifyDonation(prisma, donationId);
    expectSameShape(message!.payload, one('donation'), '$', DONATION_EXTENSIONS);
  });

  it('the totals messages carry the campaign objects', async () => {
    const [stream, team] = await buildTiltifyTotals(prisma, channelId);
    if (!stream || !team) throw new Error('no totals');
    expectSameShape(stream.payload, one('stream-campaign'));
    expectSameShape(team.payload, one('team-campaign'));
    expect(stream.payload).toEqual((await get(`/campaigns/${channelId}`)).body);
    expect(team.payload).toEqual((await get(`/campaigns/${eventId}`)).body);
  });
});
