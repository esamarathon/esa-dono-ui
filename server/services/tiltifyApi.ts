import type { FundTarget, Milestone, Prisma, Reward } from '@prisma/client';
import { httpError } from '../lib/httpError.js';
import prisma from '../lib/prisma.js';
import { incentiveOwnerId } from '@dono/shared';
import { MILESTONE_ORDER } from './milestones.js';
import {
  buildTiltifyCampaign,
  enteredMoney,
  money,
  tiltifyImage,
  type TiltifyCampaignSource,
} from './webhooks/tiltifyPayload.js';

/**
 * The Tiltify-compatible REST API (PRD-0002 §R, ADR-0010): the read routes that
 * kollekt and esa-layouts-v2 used to call on ESATiltifyBridge. Responses are BARE
 * Tiltify-v5 objects and arrays (the bridge unwrapped Tiltify's `{ data }`), with
 * every field the bridge returns (ADR-0014).
 *
 * A Tiltify "campaign" is our Channel; the "team campaign" is our Event. A shared
 * incentive (`channel_id = null`) belongs to its Event (ADR-0012). Like a Tiltify
 * team-level incentive, the Event (team campaign) lists it. Every Channel of that
 * Event lists it too, with the same id and body, as Tiltify lists a team incentive
 * shared with its streams (ADR-0014). A consumer that reads both lists must keep each
 * id once; esa-layouts-v2 and Kollekt do not do so yet (#491).
 *
 * Optional ESA `/lookup/` routes alone return `{ campaign_id, incentive }` for any
 * incentive of the context Event, including history. `campaign_id` is the owner:
 * the Channel, or the Event for a shared incentive. Ordinary lists and poll detail
 * retain their narrower scope.
 *
 * An unknown or out-of-scope id throws `httpError(404)`.
 */

/** Prisma `where` for the incentives a campaign lists. */
type IncentiveScope =
  | { event_id: string; OR: Array<{ channel_id: string | null }> }
  | { event_id: string; channel_id: null };

const iso = (d: Date) => d.toISOString();

/**
 * A Channel or an Event by id; 404 when neither. Inactive ones still resolve:
 * kollekt keeps old campaigns.
 */
async function resolveCampaign(id: string): Promise<TiltifyCampaignSource> {
  const channel = await prisma.channel.findUnique({ where: { id }, include: { event: true } });
  if (channel) return { kind: 'channel', row: channel };
  const event = await prisma.event.findUnique({ where: { id } });
  if (event) return { kind: 'event', row: event };
  throw httpError(404, 'Campaign not found');
}

/** A Channel lists its own and its Event's shared incentives; an Event lists its shared ones. */
async function incentiveScope(id: string): Promise<IncentiveScope> {
  const campaign = await resolveCampaign(id);
  if (campaign.kind === 'event') return { event_id: campaign.row.id, channel_id: null };
  return {
    event_id: campaign.row.event_id,
    OR: [{ channel_id: campaign.row.id }, { channel_id: null }],
  };
}

/** Optional ESA by-id lookups allow any incentive of the context Event. */
async function lookupScope(id: string) {
  const campaign = await resolveCampaign(id);
  return { event_id: campaign.kind === 'channel' ? campaign.row.event_id : campaign.row.id };
}

/**
 * `campaigns/{id}`: a Channel as a stream (`team_campaign_id` = its Event) or an
 * Event as a team campaign. Both have `team_id: null` (ADR-0014).
 */
export async function getCampaign(id: string) {
  return buildTiltifyCampaign(prisma, await resolveCampaign(id));
}

function tiltifyReward(r: Reward) {
  return {
    id: r.id,
    legacy_id: 0,
    name: r.title,
    description: r.description,
    active: r.is_active,
    highlighted: false,
    amount: enteredMoney(r.cost_cents),
    fair_market_value: enteredMoney(0),
    image: tiltifyImage(r.image_url),
    quantity: r.quantity_total,
    quantity_remaining:
      r.quantity_total == null ? null : Math.max(0, r.quantity_total - r.quantity_claimed),
    starts_at: null,
    ends_at: null,
    inserted_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  };
}

/** `campaign/{id}/rewards`. `amount` is the cost; `quantity_remaining` is null when unlimited. */
export async function listRewards(id: string) {
  const where = await incentiveScope(id);
  const rewards = await prisma.reward.findMany({ where, orderBy: { created_at: 'asc' } });
  return rewards.map(tiltifyReward);
}

/** ESA-only envelope; the ordinary Tiltify list keeps its own/shared scope and bare DTOs. */
export async function lookupReward(id: string, rewardId: string) {
  const reward = await prisma.reward.findFirst({
    where: { id: rewardId, ...(await lookupScope(id)) },
  });
  if (!reward) throw httpError(404, 'Reward not found');
  return { campaign_id: incentiveOwnerId(reward), incentive: tiltifyReward(reward) };
}

function tiltifyTarget(g: FundTarget) {
  return {
    id: g.id,
    legacy_id: 0,
    name: g.title,
    active: g.is_active,
    amount: enteredMoney(g.target_cents),
    amount_raised: money(g.current_cents),
    ends_at: null,
    inserted_at: iso(g.created_at),
    updated_at: iso(g.updated_at),
  };
}

/** `campaign/{id}/targets`: our FundTargets. `amount` is the target, `amount_raised` the progress. */
export async function listTargets(id: string) {
  const where = await incentiveScope(id);
  const targets = await prisma.fundTarget.findMany({ where, orderBy: { created_at: 'asc' } });
  return targets.map(tiltifyTarget);
}

/** ESA-only target lookup in the context Event, including inactive history. */
export async function lookupTarget(id: string, targetId: string) {
  const target = await prisma.fundTarget.findFirst({
    where: { id: targetId, ...(await lookupScope(id)) },
  });
  if (!target) throw httpError(404, 'Target not found');
  return { campaign_id: incentiveOwnerId(target), incentive: tiltifyTarget(target) };
}

const pollInclude = {
  // Only approved options: a write-in awaiting approval (or rejected) is not public.
  // Most-voted first, like the public poll list (routes/polls.ts).
  options: { where: { status: 'ACTIVE' }, orderBy: { votes_cents: 'desc' as const } },
} satisfies Prisma.PollInclude;

type PollRow = Prisma.PollGetPayload<{ include: typeof pollInclude }>;

/** Options have no timestamps of their own; they carry their poll's. A poll has no target. */
function tiltifyPoll(p: PollRow, now: Date) {
  return {
    id: p.id,
    legacy_id: 0,
    name: p.title,
    active: p.is_active && (!p.ends_at || p.ends_at > now),
    amount_raised: money(p.total_votes_cents),
    goal: null,
    ends_at: p.ends_at ? iso(p.ends_at) : null,
    inserted_at: iso(p.created_at),
    updated_at: iso(p.updated_at),
    options: p.options.map((o) => ({
      id: o.id,
      legacy_id: 0,
      name: o.label,
      amount_raised: money(o.votes_cents),
      inserted_at: iso(p.created_at),
      updated_at: iso(p.updated_at),
    })),
  };
}

/** `campaign/{id}/polls`. */
export async function listPolls(id: string) {
  const where = await incentiveScope(id);
  const polls = await prisma.poll.findMany({
    where,
    include: pollInclude,
    orderBy: { created_at: 'asc' },
  });
  const now = new Date();
  return polls.map((p) => tiltifyPoll(p, now));
}

/** `campaign/{id}/polls/{poll_id}`: 404 unless the poll is listed under that campaign. */
export async function getPoll(id: string, pollId: string) {
  const where = await incentiveScope(id);
  const poll = await prisma.poll.findFirst({
    where: { AND: [{ id: pollId }, where] },
    include: pollInclude,
  });
  if (!poll) throw httpError(404, 'Poll not found');
  return tiltifyPoll(poll, new Date());
}

/** ESA-only poll lookup; approved options and active/amount fields use the ordinary builder. */
export async function lookupPoll(id: string, pollId: string) {
  const poll = await prisma.poll.findFirst({
    where: { id: pollId, ...(await lookupScope(id)) },
    include: pollInclude,
  });
  if (!poll) throw httpError(404, 'Poll not found');
  return { campaign_id: incentiveOwnerId(poll), incentive: tiltifyPoll(poll, new Date()) };
}

/** A milestone has no Tiltify legacy id; 0 is Tiltify's "none" (ADR-0014 Decision 1). */
function tiltifyMilestone(m: Milestone) {
  return {
    id: m.id,
    legacy_id: 0,
    name: m.title,
    active: m.is_active,
    amount: enteredMoney(m.amount_cents),
    inserted_at: iso(m.created_at),
    updated_at: iso(m.updated_at),
  };
}

/**
 * `campaign/{id}/milestones` (#499, ADR-0014 Decision 9): an Event lists its own
 * milestones, a Channel only its own. Unlike shared incentives, an Event's milestones
 * are not repeated under its Channels, as the bridge showed. Inactive ones are listed
 * with `active: false`.
 */
export async function listMilestones(id: string) {
  const campaign = await resolveCampaign(id);
  const milestones = await prisma.milestone.findMany({
    where:
      campaign.kind === 'event'
        ? { event_id: campaign.row.id, channel_id: null }
        : { channel_id: campaign.row.id },
    orderBy: MILESTONE_ORDER,
  });
  return milestones.map(tiltifyMilestone);
}

/** `campaign/{id}/matches`: we have none, so `[]` for a known id. */
export async function listMatches(id: string): Promise<never[]> {
  await resolveCampaign(id);
  return [];
}
