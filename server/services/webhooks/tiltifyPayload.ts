import type { Channel, Event, Prisma } from '@prisma/client';
import { channelTotalCents, eventTotalCents } from '../../lib/donationTotals.js';
import {
  liveClaimWhere,
  liveCreditBackedClaimWhere,
  liveRowWhere,
  readRewardFundingTx,
} from '../poolAccounting.js';

/**
 * Tiltify-shaped webhook messages (PRD-0002 §T, ADR-0009) for the consumers that
 * were built for Tiltify: kollekt and esa-layouts-v2. They read BARE Tiltify-v5
 * objects from the `tiltify` topic exchange, so there is no envelope.
 *
 * Consumer facts (kollekt@524f276, esa-layouts-v2@1c8ea49):
 * - every id must parse as a GUID (kollekt `Guid.Parse`), which UUIDs do;
 * - `amount.value` is a decimal STRING (layouts `parseFloat`, kollekt `decimal.Parse`);
 * - `donor_name` must be non-empty or layouts ignores the donation;
 * - layouts removes a known donation whose `donor_name` is `"Anonymous"`, and adds
 *   one only when `completed_at` is present;
 * - kollekt reads `reward_claims[]` and the scalar `poll_id`/`poll_option_id`/`target_id`.
 *
 * Every object carries every field ESATiltifyBridge returns, with Tiltify's names,
 * types and meaning (ADR-0014). A field we have no equivalent for gets Tiltify's
 * "none" value (`null`, `0`, `false`, an empty image). The recorded bridge responses
 * are in `test/fixtures/tiltify-bridge/`.
 */

type Tx = Prisma.TransactionClient;

export interface TiltifyMessage {
  messageType: 'tiltify.donation' | 'tiltify.fact.updated';
  routingKey: string;
  payload: Record<string, unknown>;
}

/** The currency of every donation (Stripe charges one currency), upper-cased for Tiltify. */
export function tiltifyCurrency(): string {
  return (process.env.STRIPE_CURRENCY || 'usd').toUpperCase();
}

/**
 * The donor's answer to a reward's question: the raw `claim_data` string (§T4), or
 * null when the claim has none. A claim without fields is stored as `"{}"`, which a
 * consumer would show as a literal answer.
 */
function customQuestion(claimData: string | null): string | null {
  if (!claimData) return null;
  try {
    const parsed: unknown = JSON.parse(claimData);
    if (parsed && typeof parsed === 'object' && Object.keys(parsed).length === 0) return null;
  } catch {
    // Not JSON: pass the text through unchanged.
  }
  return claimData;
}

/** A Tiltify amount that was counted (raised, donated): a decimal string with 2 places (§T2). */
export function money(cents: number) {
  return { currency: tiltifyCurrency(), value: (cents / 100).toFixed(2) };
}

/**
 * A Tiltify amount someone entered (a cost, a target). Tiltify writes it without
 * trailing zeros: `"50"`, `"12.5"`, `"12.05"`.
 */
export function enteredMoney(cents: number) {
  const value = (cents / 100).toFixed(2).replace(/\.?0+$/, '');
  return { currency: tiltifyCurrency(), value };
}

/** A Tiltify image. We store no alt text or size; Tiltify's empty image is all null and 0. */
export function tiltifyImage(path: string | null = null) {
  return { alt: null, src: path ? absoluteUrl(path) : null, height: 0, width: 0 };
}

/** `path` on our public site. */
export function absoluteUrl(path: string): string {
  return `${(process.env.APP_BASE_URL || 'http://localhost:5173').replace(/\/+$/, '')}${path}`;
}

/** A Tiltify campaign: a Channel (a stream) or an Event (a team campaign). */
export type TiltifyCampaignSource =
  { kind: 'channel'; row: Channel & { event: Event } } | { kind: 'event'; row: Event };

/**
 * The Tiltify campaign object: `campaigns/{id}` and the totals message (ADR-0014).
 * A Channel has the stream fields (`team_campaign_id` = its Event, `team_id: null`);
 * an Event has the team-campaign fields (`team_id: null`: we have no Tiltify team).
 * `goal` is the sum of the active goals: an Event's all, a Channel's own.
 */
export async function buildTiltifyCampaign(tx: Tx, campaign: TiltifyCampaignSource) {
  const { row } = campaign;
  const isChannel = campaign.kind === 'channel';
  const [raisedCents, targets] = await Promise.all([
    isChannel ? channelTotalCents(tx, row.id) : eventTotalCents(tx, row.id),
    tx.fundTarget.aggregate({
      where: isChannel
        ? { channel_id: row.id, is_active: true }
        : { event_id: row.id, is_active: true },
      _sum: { target_cents: true },
    }),
  ]);
  const raised = money(raisedCents);
  const target = enteredMoney(targets._sum.target_cents ?? 0);
  const url = absoluteUrl(
    campaign.kind === 'channel'
      ? `/donate/${campaign.row.event.slug}/${row.slug}`
      : `/donate/${row.slug}`,
  );
  const body: Record<string, unknown> = {
    amount_raised: raised,
    avatar: tiltifyImage(),
    currency_code: isChannel ? null : tiltifyCurrency(),
    description: null,
    donate_url: url,
    goal: target,
    has_schedule: campaign.kind === 'channel' ? Boolean(campaign.row.schedule_slug) : false,
    id: row.id,
    inserted_at: row.created_at.toISOString(),
    legacy_id: 0,
    name: row.name,
    original_goal: target,
    published_at: row.created_at.toISOString(),
    retired_at: campaign.kind === 'event' ? (campaign.row.ended_at?.toISOString() ?? null) : null,
    slug: row.slug,
    status: row.is_active ? 'published' : 'retired',
    supportable: null,
    supporting_amount_raised: isChannel ? null : raised,
    team: null,
    team_id: null,
    user: null,
    user_id: null,
    total_amount_raised: raised,
    updated_at: row.updated_at.toISOString(),
    url,
    cause_id: null,
    fundraising_event_id: null,
    parent_facts:
      campaign.kind === 'channel'
        ? [{ id: campaign.row.event.id, name: campaign.row.event.name, usage_type: 'team_event' }]
        : [],
    livestream: null,
    directed_funds: null,
  };
  if (campaign.kind === 'channel') {
    body.campaign_id = null;
    body.supporting_type = 'none';
    body.team_campaign_id = campaign.row.event_id;
  }
  return body;
}

/**
 * The Tiltify donation for `donationId`, or null when it has no Channel (an
 * unassigned donation is not published, PRD-0002 §E6).
 *
 * `hidden` (a moderator removed it from the overlay, §T5): `donor_name` becomes
 * `"Anonymous"`, `donor_comment` null and `completed_at` is OMITTED, so an overlay
 * that shows it removes it, and one that never saw it does not add it.
 */
export async function buildTiltifyDonation(
  tx: Tx,
  donationId: string,
): Promise<TiltifyMessage | null> {
  const donation = await tx.donation.findUnique({
    where: { id: donationId },
    include: {
      channel: { select: { id: true, slug: true, event_id: true } },
      // What the donation actually paid for: a pledge item that failed at
      // fulfilment has no row. Reversed rows are left out.
      reward_claims: {
        where: liveClaimWhere(),
        orderBy: { created_at: 'asc' },
      },
      // A write-in (POLL_CUSTOM) vote counts once its option is approved (ACTIVE).
      poll_votes: {
        where: { ...liveRowWhere(), poll_option: { status: 'ACTIVE' } },
        orderBy: { created_at: 'asc' },
      },
      contributions: { where: liveRowWhere(), orderBy: { created_at: 'asc' } },
    },
  });
  if (!donation?.channel) return null;

  const hidden = donation.hidden_from_overlay;
  const votes = donation.poll_votes.map((v) => ({
    poll_id: v.poll_id,
    poll_option_id: v.poll_option_id,
  }));
  // Pooled rows split donor/auto provenance internally. Consumers see one
  // selection per option/target, with its full allocation, never its source.
  const publicVotes =
    donation.pledge_amount_cents === null
      ? votes
      : [...new Map(votes.map((vote) => [vote.poll_option_id, vote])).values()];
  const targetAmounts = new Map<string, number>();
  for (const row of donation.contributions)
    targetAmounts.set(row.target_id, (targetAmounts.get(row.target_id) ?? 0) + row.amount_cents);
  const contributions =
    donation.pledge_amount_cents === null
      ? donation.contributions.map((c) => ({
          target_id: c.target_id,
          amount: money(c.amount_cents),
        }))
      : [...targetAmounts].map(([target_id, cents]) => ({ target_id, amount: money(cents) }));
  const creditClaims = await tx.rewardClaim.findMany({
    where: liveCreditBackedClaimWhere(donationId),
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
  });
  const carried = [];
  for (const claim of creditClaims) {
    if ((await readRewardFundingTx(tx, claim)).carrier_donation_id === donationId)
      carried.push(claim);
  }
  const claims = [
    ...donation.reward_claims.filter(
      (claim) => !creditClaims.some((credit) => credit.id === claim.id),
    ),
    ...carried,
  ].map((c) => ({
    id: c.id,
    reward_id: c.reward_id,
    quantity: 1,
    custom_question: customQuestion(c.claim_data),
  }));
  const createdAt = donation.created_at.toISOString();

  const payload: Record<string, unknown> = {
    id: donation.id,
    legacy_id: 0,
    amount: { ...money(donation.amount_cents), value_cents: donation.amount_cents },
    donor_name: hidden ? 'Anonymous' : donation.donor_name?.trim() || 'Anonymous',
    donor_comment: hidden ? null : (donation.comment ?? null),
    created_at: createdAt,
    ...(hidden ? {} : { completed_at: createdAt }),
    campaign_id: donation.channel.id,
    team_event_id: donation.channel.event_id,
    fundraising_event_id: null,
    sustained: false,
    // Scalars carry the FIRST item, because kollekt reads them today; the arrays
    // carry the full set (kollekt#35 moves kollekt to the arrays).
    reward_id: claims[0]?.reward_id ?? null,
    reward_claims: claims,
    poll_id: publicVotes[0]?.poll_id ?? null,
    poll_option_id: publicVotes[0]?.poll_option_id ?? null,
    poll_votes: publicVotes,
    target_id: contributions[0]?.target_id ?? null,
    target_contributions: contributions,
  };
  return {
    messageType: 'tiltify.donation',
    routingKey: `${donation.channel.slug}.donation`,
    payload,
  };
}

/**
 * The Tiltify totals ("fact") messages for a Channel and its Event (§T7): one
 * each, because consumers match a total on its `id`. The body is the campaign
 * object, as the bridge sent it (ADR-0014). `total_amount_raised` follows the
 * money-total rule (lib/donationTotals.ts).
 */
export async function buildTiltifyTotals(tx: Tx, channelId: string): Promise<TiltifyMessage[]> {
  const channel = await tx.channel.findUnique({
    where: { id: channelId },
    include: { event: true },
  });
  if (!channel) return [];
  const fact = async (slug: string, source: TiltifyCampaignSource): Promise<TiltifyMessage> => ({
    messageType: 'tiltify.fact.updated',
    routingKey: `${slug}.fact.updated`,
    payload: await buildTiltifyCampaign(tx, source),
  });
  return [
    await fact(channel.slug, { kind: 'channel', row: channel }),
    await fact(channel.event.slug, { kind: 'event', row: channel.event }),
  ];
}
