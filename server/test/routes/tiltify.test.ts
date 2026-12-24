import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import crypto from 'crypto';
import tiltifyRouter from '../../routes/tiltify.js';
import { buildTiltifyTotals } from '../../services/webhooks/tiltifyPayload.js';

/**
 * Contract tests for the Tiltify-compatible read API (PRD-0002 §R, #117).
 *
 * The assertions mirror what each consumer reads (kollekt@524f276 C# models,
 * esa-layouts-v2@1c8ea49 `util/tiltify.ts` + `fundraising.ts`):
 * - kollekt: `Guid` ids (non-null for incentives), `team_id` as a Guid string or
 *   null, amounts parsed with `decimal.Parse(value, InvariantCulture)`; the poll
 *   and incentive lists are bare arrays;
 * - layouts: `total_amount_raised.value`, polls with `active`, `amount_raised.value`,
 *   `id`, `name`, `options[]`; milestones (`amount.value`) and matches arrays.
 */

const prisma = createDatabaseClient();
const rand = () => crypto.randomUUID().replace(/-/g, '').slice(0, 8);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * kollekt `decimal.Parse(..., InvariantCulture)` and layouts `parseFloat` both accept
 * this. A raised amount has 2 decimals; an entered one (a cost, a target) has no
 * trailing zeros, as on Tiltify (ADR-0014).
 */
const DECIMAL = /^\d+(\.\d{1,2})?$/;

function createApp() {
  const app = express();
  app.use('/api/tiltify', tiltifyRouter);
  return app;
}
const get = (path: string) => request(createApp()).get(`/api/tiltify${path}`);

/** kollekt deserializes `inserted_at`/`updated_at` as `DateTime?`: ISO-8601 UTC. */
function expectDate(value: unknown) {
  expect(value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
  expect(Number.isNaN(Date.parse(value as string))).toBe(false);
}

function expectAmount(amount: unknown, value?: string) {
  expect(amount).toEqual({
    currency: expect.stringMatching(/^[A-Z]{3}$/),
    value: expect.any(String),
  });
  const v = (amount as { value: string }).value;
  expect(v).toMatch(DECIMAL);
  if (value !== undefined) expect(v).toBe(value);
}

describe('Tiltify-compatible REST API (#117)', () => {
  let eventId = '';
  let eventSlug = '';
  let channelA = '';
  let channelB = '';
  let donorId = '';
  const ids = { rewards: [] as string[], goals: [] as string[], polls: [] as string[] };
  let sharedReward = '';
  let ownRewardA = '';
  let ownRewardB = '';
  let sharedPoll = '';
  let sharedTarget = '';
  let ownTargetA = '';
  let ownPollB = '';
  let approvedOption = '';
  const milestones: Record<string, string> = {};

  beforeAll(async () => {
    eventSlug = `tapi-event-${rand()}`;
    const event = await prisma.event.create({
      data: { name: 'Tiltify API Event', slug: eventSlug, is_active: true },
    });
    eventId = event.id;
    const mk = (n: string) =>
      prisma.channel.create({
        data: { name: `TAPI ${n} ${rand()}`, slug: `tapi-${n}-${rand()}`, event_id: eventId },
      });
    channelA = (await mk('a')).id;
    channelB = (await mk('b')).id;
    await prisma.event.update({ where: { id: eventId }, data: { primary_channel_id: channelA } });

    const reward = async (title: string, channel_id: string | null, extra = {}) => {
      const r = await prisma.reward.create({
        data: { title, type: 'DIGITAL', cost_cents: 500, channel_id, event_id: eventId, ...extra },
      });
      ids.rewards.push(r.id);
      return r.id;
    };
    sharedReward = await reward('Shared shoutout', null, {
      quantity_total: 10,
      quantity_claimed: 3,
    });
    ownRewardA = await reward('A only', channelA, { is_active: false });
    ownRewardB = await reward('B only', channelB);

    const target = await prisma.fundTarget.create({
      data: {
        event_id: eventId,
        title: 'Shared goal',
        target_cents: 100_000,
        current_cents: 2_550,
        channel_id: null,
      },
    });
    ids.goals.push(target.id);
    sharedTarget = target.id;
    const ownTarget = await prisma.fundTarget.create({
      data: { event_id: eventId, title: 'A goal', target_cents: 5_000, channel_id: channelA },
    });
    ownTargetA = ownTarget.id;
    ids.goals.push(ownTarget.id);

    const poll = await prisma.poll.create({
      data: {
        event_id: eventId,
        title: 'Shared poll',
        channel_id: null,
        total_votes_cents: 1_500,
        options: {
          create: [
            { label: 'Approved', votes_cents: 1_000 },
            { label: 'Waiting', votes_cents: 500, status: 'PENDING_APPROVAL' },
            { label: 'Rejected', status: 'REJECTED' },
          ],
        },
      },
      include: { options: true },
    });
    sharedPoll = poll.id;
    approvedOption = poll.options.find((o) => o.label === 'Approved')!.id;
    ids.polls.push(poll.id);
    const ended = await prisma.poll.create({
      data: {
        title: 'B ended',
        channel_id: channelB,
        event_id: eventId,
        ends_at: new Date(Date.now() - 60_000),
      },
    });
    ownPollB = ended.id;
    ids.polls.push(ended.id);

    for (const [key, data] of [
      ['eventBig', { amount_cents: 500_000 }],
      ['eventSmall', { amount_cents: 1_250, is_active: false }],
      ['channelA', { amount_cents: 20_000, channel_id: channelA }],
      ['channelB', { amount_cents: 30_000, channel_id: channelB }],
    ] as const) {
      milestones[key] = (
        await prisma.milestone.create({ data: { title: key, event_id: eventId, ...data } })
      ).id;
    }

    const donor = await prisma.donor.create({ data: { email: `tapi-${rand()}@example.com` } });
    donorId = donor.id;
    const donate = (channel_id: string | null, amount_cents: number, status = 'COMPLETED') =>
      prisma.donation.create({
        data: {
          external_id: `tapi-${rand()}`,
          donor_id: donorId,
          amount_cents,
          status,
          channel_id,
          event_id: channel_id ? eventId : null,
        },
      });
    await donate(channelA, 1_000);
    await donate(channelA, 250, 'REFUNDED'); // counts (wallet refund, §E7)
    await donate(channelA, 4_000, 'CHARGEBACK'); // does not count
    await donate(channelB, 1_234);
    await donate(null, 9_999); // unassigned: no Event total
  });

  afterAll(async () => {
    await prisma.donation.deleteMany({ where: { donor_id: donorId } });
    await prisma.donor.deleteMany({ where: { id: donorId } });
    await prisma.pollOption.deleteMany({ where: { poll_id: { in: ids.polls } } });
    await prisma.poll.deleteMany({ where: { id: { in: ids.polls } } });
    await prisma.fundTarget.deleteMany({ where: { id: { in: ids.goals } } });
    await prisma.reward.deleteMany({ where: { id: { in: ids.rewards } } });
    await prisma.milestone.deleteMany({ where: { event_id: eventId } });
    await prisma.event.update({ where: { id: eventId }, data: { primary_channel_id: null } });
    await prisma.channel.deleteMany({ where: { event_id: eventId } });
    await prisma.event.deleteMany({ where: { id: eventId } });
    await prisma.$disconnect();
  });

  describe('campaigns/{id}', () => {
    it('a Channel is a stream whose team_campaign_id is its Event (ADR-0014)', async () => {
      const res = await get(`/campaigns/${channelA}`);
      expect(res.status).toBe(200);
      expect(res.body).not.toHaveProperty('data'); // bare, like the bridge
      expect(res.body).toMatchObject({
        id: channelA,
        team_id: null,
        team_campaign_id: eventId,
        status: 'published',
      });
      expect(res.body.id).toMatch(UUID);
      expect(res.body.slug).toMatch(/^tapi-a-/);
      expectDate(res.body.inserted_at);
      expectDate(res.body.updated_at);
      // 10.00 completed + 2.50 refunded; the chargeback does not count.
      expectAmount(res.body.total_amount_raised, '12.50');
      expect(res.body.amount_raised).toEqual(res.body.total_amount_raised);
    });

    it('an Event is a team campaign with team_id null and the sum of its Channels', async () => {
      const res = await get(`/campaigns/${eventId}`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: eventId, slug: eventSlug, team_id: null });
      // 12.50 (A) + 12.34 (B); the unassigned 99.99 is not in any Event.
      expectAmount(res.body.total_amount_raised, '24.84');
    });

    it('matches the fact.updated message exactly (layouts re-reads it when a total drops, §E7)', async () => {
      const [channelFact, eventFact] = await buildTiltifyTotals(prisma, channelA);
      if (!channelFact || !eventFact) throw new Error('no totals');
      const [c, e] = await Promise.all([
        get(`/campaigns/${channelA}`),
        get(`/campaigns/${eventId}`),
      ]);
      expect(c.body.total_amount_raised).toEqual(channelFact.payload.total_amount_raised);
      expect(e.body.total_amount_raised).toEqual(eventFact.payload.total_amount_raised);
    });

    it('an inactive Channel still resolves, as retired (kollekt keeps old campaigns)', async () => {
      await prisma.channel.update({ where: { id: channelB }, data: { is_active: false } });
      try {
        const res = await get(`/campaigns/${channelB}`);
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('retired');
      } finally {
        await prisma.channel.update({ where: { id: channelB }, data: { is_active: true } });
      }
    });

    it('returns 404 for an unknown id (kollekt: "Unknown campaign"; layouts: skipped)', async () => {
      expect((await get(`/campaigns/${crypto.randomUUID()}`)).status).toBe(404);
      expect((await get('/campaigns/not-a-uuid')).status).toBe(404);
    });
  });

  describe('campaign/{id}/rewards', () => {
    it('a Channel lists its own rewards and the shared ones; inactive stay listed', async () => {
      const res = await get(`/campaign/${channelA}/rewards?limit=100`);
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      const byId = new Map(res.body.map((r: { id: string }) => [r.id, r]));
      // Other test files leave shared incentives in the DB: check ours, not the exact list.
      expect(byId.has(sharedReward)).toBe(true);
      expect(byId.has(ownRewardA)).toBe(true);
      expect(byId.has(ownRewardB)).toBe(false); // another Channel's
      expect(byId.get(ownRewardA)).toMatchObject({ name: 'A only', active: false });
      const shared = byId.get(sharedReward) as Record<string, unknown>;
      expect(shared).toMatchObject({
        name: 'Shared shoutout',
        active: true,
        quantity: 10,
        quantity_remaining: 7,
      });
      expectAmount(shared.amount, '5');
      expectDate(shared.inserted_at); // kollekt DateTime?
      for (const id of [sharedReward, ownRewardA]) expect(id).toMatch(UUID); // kollekt Guid
    });

    it('the shared reward is listed under every Channel of the Event (#117 Q2)', async () => {
      const res = await get(`/campaign/${channelB}/rewards`);
      const listed = res.body.map((r: { id: string }) => r.id);
      expect(listed).toEqual(expect.arrayContaining([sharedReward, ownRewardB]));
      expect(listed).not.toContain(ownRewardA);
      const unlimited = res.body.find((r: { id: string }) => r.id === ownRewardB);
      expect(unlimited).toMatchObject({ quantity: null, quantity_remaining: null });
    });

    it('an Event lists only its shared incentives, like a Tiltify team campaign (ADR-0012)', async () => {
      const listed = async (kind: string) =>
        (await get(`/campaign/${eventId}/${kind}`)).body.map((r: { id: string }) => r.id);
      expect(await listed('rewards')).toEqual([sharedReward]);
      expect(await listed('targets')).toEqual([sharedTarget]);
      expect(await listed('polls')).toEqual([sharedPoll]);
    });

    it('a shared reward, poll and target are the same row in the Event list and every Channel list (ADR-0014)', async () => {
      // Tiltify lists a team incentive shared with its streams the same way: one id, an
      // identical body. A consumer that reads both lists keeps each id once.
      for (const [kind, id] of [
        ['rewards', sharedReward],
        ['polls', sharedPoll],
        ['targets', sharedTarget],
      ] as const) {
        const copies = async (campaign: string) =>
          (await get(`/campaign/${campaign}/${kind}`)).body.filter(
            (r: { id: string }) => r.id === id,
          );
        const fromEvent = await copies(eventId);
        expect(fromEvent).toHaveLength(1);
        expect(await copies(channelA)).toEqual(fromEvent);
        expect(await copies(channelB)).toEqual(fromEvent);
      }
      // Like a Tiltify stream, every Channel serves the shared poll by id.
      const detail = async (campaign: string) =>
        (await get(`/campaign/${campaign}/polls/${sharedPoll}`)).body;
      const fromEventDetail = await detail(eventId);
      expect(await detail(channelA)).toEqual(fromEventDetail);
      expect(await detail(channelB)).toEqual(fromEventDetail);
    });

    it("a Channel's own incentive is in its list but not in the Event list (#491)", async () => {
      for (const [kind, channel, id] of [
        ['rewards', channelA, ownRewardA],
        ['polls', channelB, ownPollB],
        ['targets', channelA, ownTargetA],
      ] as const) {
        const listed = async (campaign: string) =>
          (await get(`/campaign/${campaign}/${kind}`)).body.map((r: { id: string }) => r.id);
        expect(await listed(channel)).toContain(id);
        expect(await listed(eventId)).not.toContain(id);
      }
    });

    it('returns 404 for an unknown campaign', async () => {
      for (const kind of ['rewards', 'targets', 'polls', 'milestones', 'matches']) {
        expect((await get(`/campaign/${crypto.randomUUID()}/${kind}`)).status).toBe(404);
      }
    });
  });

  describe('campaign/{id}/targets', () => {
    it('lists FundTargets as targets with amount (target) and amount_raised (kollekt TiltifyTarget)', async () => {
      const res = await get(`/campaign/${channelA}/targets?limit=100`);
      expect(res.status).toBe(200);
      const target = res.body.find((t: { id: string }) => t.id === ids.goals[0]);
      expect(target).toMatchObject({ name: 'Shared goal', active: true });
      expectAmount(target.amount, '1000');
      expectAmount(target.amount_raised, '25.50');
      expectDate(target.inserted_at);
    });
  });

  describe('campaign/{id}/polls', () => {
    it('lists polls with only approved options (layouts + kollekt TiltifyPoll)', async () => {
      const res = await get(`/campaign/${channelA}/polls?limit=100`);
      expect(res.status).toBe(200);
      const listed = res.body.map((p: { id: string }) => p.id);
      expect(listed).toContain(sharedPoll);
      expect(listed).not.toContain(ownPollB); // another Channel's
      const poll = res.body.find((p: { id: string }) => p.id === sharedPoll);
      // layouts keeps a poll only when active && amount_raised.value && id && name && options.
      expect(poll).toMatchObject({ id: sharedPoll, name: 'Shared poll', active: true });
      expectAmount(poll.amount_raised, '15.00');
      expectDate(poll.inserted_at);
      expect(poll.options).toHaveLength(1);
      expect(poll.options[0]).toMatchObject({ id: approvedOption, name: 'Approved' });
      expectAmount(poll.options[0].amount_raised, '10.00');
    });

    it('a poll past ends_at is inactive', async () => {
      const res = await get(`/campaign/${channelB}/polls`);
      const ended = res.body.find((p: { id: string }) => p.id === ownPollB);
      expect(ended).toMatchObject({ active: false, options: [] });
    });

    it('polls/{poll_id} returns one poll listed under the campaign', async () => {
      const res = await get(`/campaign/${channelB}/polls/${sharedPoll}`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: sharedPoll, name: 'Shared poll' });
      expect(res.body.options.map((o: { id: string }) => o.id)).toEqual([approvedOption]);
    });

    it('polls/{poll_id} serves a shared poll from its Event, and is 404 for another Channel or nobody', async () => {
      expect((await get(`/campaign/${eventId}/polls/${sharedPoll}`)).body.id).toBe(sharedPoll);
      expect((await get(`/campaign/${eventId}/polls/${ownPollB}`)).status).toBe(404);
      expect((await get(`/campaign/${channelA}/polls/${ownPollB}`)).status).toBe(404);
      expect((await get(`/campaign/${channelA}/polls/${crypto.randomUUID()}`)).status).toBe(404);
    });
  });

  describe('campaign/{id}/milestones (#499, ADR-0014 Decision 9)', () => {
    const listed = async (campaign: string) =>
      (await get(`/campaign/${campaign}/milestones?limit=100`).expect(200)).body;

    it('an Event lists its own milestones, inactive ones included, by amount', async () => {
      const body = await listed(eventId);
      expect(body.map((m: { id: string }) => m.id)).toEqual([
        milestones.eventSmall,
        milestones.eventBig,
      ]);
      expect(body[0]).toMatchObject({ name: 'eventSmall', active: false, legacy_id: 0 });
      // An entered amount: no trailing zeros (ADR-0014 Decision 1).
      expectAmount(body[0].amount, '12.5');
      expectAmount(body[1].amount, '5000');
      expectDate(body[1].inserted_at);
      expectDate(body[1].updated_at);
    });

    it("a Channel lists only its own, never its Event's or another Channel's", async () => {
      const body = await listed(channelA);
      expect(body.map((m: { id: string }) => m.id)).toEqual([milestones.channelA]);
      expect(body[0]).toMatchObject({ name: 'channelA', active: true });
      expectAmount(body[0].amount, '200');
    });
  });

  describe('matches', () => {
    it('are empty arrays for a known Channel or Event', async () => {
      for (const id of [channelA, eventId]) {
        const x = await get(`/campaign/${id}/matches?status=active&limit=100`);
        expect(x.status).toBe(200);
        expect(x.body).toEqual([]);
      }
    });
  });
});
