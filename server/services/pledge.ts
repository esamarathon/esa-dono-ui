import crypto from 'crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Prisma } from '@prisma/client';
import {
  DEFAULT_MAX_ENTRY_CHARS,
  MIN_SPEND_CENTS,
  claimAnswerError,
  effectiveStock,
  parsePledgePlan,
  planAutoPollPick,
  planPledge,
  rewardLineLabel,
  sameVariant,
  sellableUnits,
  unitKey,
  type AutoPollPick,
  type PledgePlan,
  type PledgeItemKind,
  type PledgeSelection,
  type AutoOptOut,
  targetEligibility,
  pollEligibility,
  pollOptionEligibility,
  rewardEligibility,
} from '@dono/shared';
import prisma from '../lib/prisma.js';
import { withSpan } from '../lib/tracing.js';
import { httpError } from '../lib/httpError.js';
import { isFeatureFlagEnabledTx } from './featureFlags.js';
import { isStripeConfigured, createCheckoutSession, pledgeCheckoutRequest } from './stripe.js';
import { pledgeShippingItems, shippingListDescription } from './paymentDescription.js';
import type Stripe from 'stripe';
import { intakeDonation } from './donation.js';
import { assertEventAcceptsSpend } from './events.js';
import { PLEDGE_TTL_MS } from '../config.js';
import { textWordTokens } from './blockedWords.js';

export interface PledgeItemInput {
  kind: PledgeItemKind;
  target_id: string;
  amount_cents?: number;
  poll_id?: string | null;
  /** Always present (never undefined), matching PlannedSelection (#67). */
  variant_id: string | null;
  data?: unknown;
  quantity?: number;
  /** Array position is the default; clients may keep order after removing a row. */
  insertion_order?: number;
}

export interface CreatePledgeInput {
  email?: string | null;
  comment?: string | null;
  display_name?: string | null;
  items: PledgeItemInput[];
  pledge_amount_cents: number;
  draft_id: string;
  plan: PledgePlan;
  channel_id: string;
  /**
   * The donor removed the automatic money of these categories at review (#516).
   * Must match the shown plan; it is stored in the confirmed plan and read back
   * from it at fulfillment and by moderators.
   */
  auto_opt_out?: unknown;
  /** Trusted session identity, resolved BEFORE planning. Never looked up by email. */
  walletDonorId?: string | null;
  /** Rejected even when an amount is supplied, to fail closed for old clients. */
  top_up_cents?: unknown;
}

/** The read shape every pledge path loads: its items and, through its Channel,
 *  the Event its money goes to (#581 — the receipt shows its own Event).
 *  `services/checkout.ts` reads pledges with the same shape. */
export const PLEDGE_INCLUDE = {
  items: true,
  channel: { select: { name: true, event: { select: { name: true, slug: true } } } },
};

type StoredPledge = Prisma.PendingPledgeGetPayload<{
  include: {
    items: true;
    channel: { select: { name: true; event: { select: { name: true; slug: true } } } };
  };
}>;

export function pledgePaymentState(
  pledge: Pick<
    StoredPledge,
    | 'status'
    | 'format'
    | 'fulfilled_by_donation_id'
    | 'non_payment_confirmed_at'
    | 'wallet_hold_status'
    | 'checkout_session_status'
    | 'checkout_requested_at'
    | 'checkout_session_id'
  >,
) {
  if (
    pledge.status === 'FULFILLED' ||
    pledge.status === 'LEGACY_PAID' ||
    pledge.status === 'PAYMENT_REVIEW'
  )
    return pledge.status;
  // A linked legacy receipt records cash, not original incentive fulfillment.
  // Historical FULFILLED rows keep their outcome; late receipts stay EXPIRED.
  if (pledge.format === 'LEGACY' && pledge.fulfilled_by_donation_id) return 'LEGACY_PAID';
  if (pledge.non_payment_confirmed_at && pledge.wallet_hold_status !== 'HELD') return 'NON_PAYMENT';
  if (pledge.checkout_session_status === 'complete') return 'PROCESSING';
  if (pledge.checkout_session_status === 'open') return 'OPEN';
  if (
    pledge.checkout_requested_at ||
    pledge.checkout_session_id ||
    pledge.checkout_session_status === 'unknown' ||
    (pledge.wallet_hold_status === 'HELD' && pledge.status !== 'OPEN')
  )
    return 'UNKNOWN';
  return 'READY';
}

/** Public read shape: old amounts exist ONLY on the LEGACY variant. No session secrets. */
export function pledgeResponse(pledge: StoredPledge) {
  const paymentState = pledgePaymentState(pledge);
  const canContinue =
    pledge.format === 'POOLED' &&
    pledge.status === 'OPEN' &&
    paymentState === 'OPEN' &&
    pledge.expires_at > new Date();
  const common = {
    comment: pledge.comment,
    display_name: pledge.display_name,
    channel_id: pledge.channel_id,
    /** Display name for read-only reviews; null when unassigned or the Channel is gone. */
    channel_name: pledge.channel?.name ?? null,
    /** The Event this donation's money goes to (#581), for the receipt's own
     *  Event; null when unassigned or the Channel is gone. */
    event_name: pledge.channel?.event?.name ?? null,
    event_slug: pledge.channel?.event?.slug ?? null,
    payment_state: paymentState,
    can_edit: pledge.format === 'POOLED' && paymentState === 'NON_PAYMENT',
    can_continue: canContinue,
    read_only: !(pledge.format === 'POOLED' && paymentState === 'NON_PAYMENT'),
    admin_review_required: paymentState === 'PAYMENT_REVIEW',
    donate_url: canContinue ? pledge.checkout_url : null,
    has_checkout: !!pledge.checkout_session_id,
    pledge_token: pledge.pledge_token,
    status: pledge.status,
    expires_at: pledge.expires_at,
    items: pledge.items.map((item) => ({
      kind: item.kind,
      target_id: item.target_id,
      poll_id: item.poll_id,
      variant_id: item.variant_id,
      amount_cents: item.amount_cents,
      quantity: item.quantity,
      data: item.data,
      source: item.source,
      unit_price_cents: item.unit_price_cents,
      confirmed_reward_type: item.confirmed_reward_type,
    })),
  };
  if (pledge.format === 'LEGACY') {
    return {
      ...common,
      format: 'LEGACY' as const,
      total_cents: pledge.total_cents,
      top_up_cents: pledge.top_up_cents,
    };
  }
  return {
    ...common,
    format: 'POOLED' as const,
    draft_id: pledge.draft_id!,
    pledge_amount_cents: pledge.pledge_amount_cents!,
    // Older stored plans lack later fields; parse fills their defaults (#516).
    plan: parsePledgePlan(pledge.confirmed_plan!),
    new_money_cents: pledge.new_money_cents!,
    wallet_applied_cents: pledge.held_wallet_cents,
    requires_shipping: pledge.requires_shipping,
  };
}

async function cleanText(tx: Prisma.TransactionClient, value: unknown, label: string, max: number) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw httpError(400, `${label} must be text`);
  const text = value.trim();
  if (text.length > max) throw httpError(400, `${label} exceeds maximum of ${max} characters`);
  const words = textWordTokens(text);
  for (const blocked of await tx.blockedWord.findMany()) {
    if (words.has(blocked.word.toLowerCase())) {
      throw httpError(400, `Entry contains blocked word: "${blocked.word}"`);
    }
  }
  return text || null;
}

/** Same normalization intake applies before looking up or creating the Donor. */
function normalizedEmail(email: string | null | undefined): string | null {
  return typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null;
}

/**
 * Strict shape for the donor's per-category auto-allocation opt-out (#516).
 * Absent means today's behaviour (both false); anything else must be exactly
 * `{ poll: boolean, target: boolean }`.
 */
function normalizeAutoOptOut(value: unknown): AutoOptOut {
  if (value === undefined || value === null) return { poll: false, target: false };
  if (typeof value !== 'object') throw httpError(400, 'auto_opt_out must be an object');
  const flags = value as Record<string, unknown>;
  if (typeof flags.poll !== 'boolean' || typeof flags.target !== 'boolean')
    throw httpError(400, 'auto_opt_out requires boolean poll and target');
  return { poll: flags.poll, target: flags.target };
}

/**
 * Display metadata never fails the comparison (#67, #585): `label` rides in the
 * stored plan so read-only reviews never need the live catalog, but the exact
 * comparison covers money and structure only. Applied to both sides, so a
 * corrected 409 plan can be resubmitted unchanged.
 */
function planForComparison(plan: PledgePlan): PledgePlan {
  const compared = { ...plan };
  delete compared.comment_stops_target;
  return {
    ...compared,
    selections: plan.selections.map((selection) => {
      const rest = { ...selection };
      delete rest.label;
      return rest;
    }),
    auto_poll_pick: plan.auto_poll_pick
      ? {
          poll_id: plan.auto_poll_pick.poll_id,
          option_id: plan.auto_poll_pick.option_id,
          amount_cents: plan.auto_poll_pick.amount_cents,
          label: '',
          poll_title: '',
        }
      : null,
  };
}

/**
 * Units of one (reward, variant) on the account's other pledges that can still
 * be fulfilled: unexpired OPEN, or PAYMENT_REVIEW. Matched by Wallet donor or
 * by pledge email, the keys fulfillment resolves the Donor from.
 */
async function pendingUnits(
  tx: Prisma.TransactionClient,
  donorId: string | null,
  email: string | null,
  rewardId: string,
  variantId: string | null,
): Promise<number> {
  const owner = [
    ...(donorId ? [{ wallet_donor_id: donorId }] : []),
    ...(email ? [{ donor_email: email }] : []),
  ];
  if (owner.length === 0) return 0;
  const sum = await tx.pledgeItem.aggregate({
    _sum: { quantity: true },
    where: {
      kind: 'REWARD',
      target_id: rewardId,
      variant_id: variantId,
      pledge: {
        format: 'POOLED',
        OR: owner,
        AND: [
          {
            OR: [{ status: 'OPEN', expires_at: { gt: new Date() } }, { status: 'PAYMENT_REVIEW' }],
          },
        ],
      },
    },
  });
  return sum._sum.quantity ?? 0;
}

/** Most incentive rows one pledge can carry; Pool credit has the same limit. */
const MAX_PLEDGE_ITEMS = 100;

/**
 * Validate live review inputs and atomically store the immutable plan + initial
 * Wallet hold. Existing drafts resolve first: their own held funding is never
 * compared with a fresh balance. Unknown payment attempts remain immutable.
 */
export async function createPledge(input: CreatePledgeInput) {
  return withSpan('pledge.create', async () => {
    if (input.pledge_amount_cents === undefined || input.top_up_cents !== undefined) {
      throw httpError(400, 'The donate page was updated. Reload to continue.');
    }
    if (
      typeof input.draft_id !== 'string' ||
      !input.draft_id.trim() ||
      input.draft_id.length > 128
    ) {
      throw httpError(400, 'draft_id is required (maximum 128 characters)');
    }
    // Checked before the transaction: each item costs queries under the global lock.
    if (Array.isArray(input.items) && input.items.length > MAX_PLEDGE_ITEMS)
      throw httpError(400, `Select at most ${MAX_PLEDGE_ITEMS} incentives`);
    const pledge = await prisma.$transaction(async (tx) => {
      const existing = await tx.pendingPledge.findFirst({
        where: {
          draft_id: input.draft_id,
          OR: [
            { status: { in: ['OPEN', 'FULFILLED', 'PAYMENT_REVIEW', 'LEGACY_PAID'] } },
            { non_payment_confirmed_at: null },
            { wallet_hold_status: 'HELD' },
          ],
        },
        orderBy: { created_at: 'desc' },
        include: PLEDGE_INCLUDE,
      });
      if (existing) {
        if (existing.wallet_donor_id && existing.wallet_donor_id !== input.walletDonorId) {
          throw httpError(403, 'This pledge belongs to another donor session');
        }
        return existing;
      }
      if (!Array.isArray(input.items)) throw httpError(400, 'items must be an array');
      if (
        !Number.isInteger(input.pledge_amount_cents) ||
        input.pledge_amount_cents < MIN_SPEND_CENTS ||
        input.pledge_amount_cents > 2147483647
      ) {
        throw httpError(400, 'pledge_amount_cents must be integer cents of at least 100');
      }
      if (!input.channel_id || typeof input.channel_id !== 'string')
        throw httpError(400, 'channel_id is required');
      const channel = await tx.channel.findUnique({ where: { id: input.channel_id } });
      if (!channel || !channel.is_active) throw httpError(404, 'Channel not found or inactive');
      // A new pledge needs an active Event (#396); pending pledges are immutable.
      await assertEventAcceptsSpend(tx, channel.event_id);
      const donor = input.walletDonorId
        ? await tx.donor.findUnique({ where: { id: input.walletDonorId } })
        : null;
      if (input.walletDonorId && (!donor || donor.is_frozen))
        throw httpError(403, 'Donor unavailable');
      // The account the claims will land on: the wallet donor, else the Donor
      // intake upserts for the payment email (trimmed, lower-cased).
      const capEmail = donor?.email ?? normalizedEmail(input.email);
      const capDonor =
        donor ?? (capEmail ? await tx.donor.findUnique({ where: { email: capEmail } }) : null);
      const comment = await cleanText(tx, input.comment, 'Comment', 500);
      const displayName = await cleanText(tx, input.display_name, 'Display name', 60);
      const autoOptOut = normalizeAutoOptOut(input.auto_opt_out);
      const selections: PledgeSelection[] = [];
      const displayLabels: Array<string | null> = [];
      const correctedItems: PledgeItemInput[] = [];
      const quantities = new Map<string, number>();
      const variantQuantities = new Map<string, number>();
      for (const [index, item] of input.items.entries()) {
        if (!item || !['REWARD', 'POLL_VOTE', 'TARGET', 'POLL_CUSTOM'].includes(item.kind)) {
          throw httpError(400, 'Invalid item kind');
        }
        if (typeof item.target_id !== 'string') throw httpError(400, 'target_id is required');
        if (item.variant_id != null && typeof item.variant_id !== 'string')
          throw httpError(400, 'variant_id must be a string');
        let selection: PledgeSelection = {
          kind: item.kind,
          target_id: item.target_id,
          poll_id: item.poll_id,
          amount_cents: item.amount_cents ?? 0,
          insertion_order: item.insertion_order ?? index,
        };
        let corrected = item;
        let displayLabel: string | null = null;
        if (item.kind === 'REWARD') {
          const requested = item.quantity ?? 1;
          if (!Number.isInteger(requested) || requested < 1)
            throw httpError(400, 'REWARD quantity must be a positive integer');
          const reward = await tx.reward.findUnique({
            where: { id: item.target_id },
            include: { variants: true },
          });
          if (!reward) continue;
          const already = quantities.get(reward.id) ?? 0;
          // Active and in scope (#348); stock is clipped per sellable unit below,
          // after the caps, so a sold-out reward still reports a cap breach.
          const fundable = rewardEligibility(reward, channel, requested, already);
          if (!fundable.ok && fundable.reason !== 'sold_out') continue;
          // Unit identity (#67): the reward sells one unit per variant row and a
          // variant-less reward only its base unit; an unknown, inactive or
          // mismatched variant drops the line like an unknown reward.
          const variantId = item.variant_id ?? null;
          const unit = sellableUnits(reward).find((u) => sameVariant(u.variant?.id, variantId));
          const variant = unit?.variant ?? null;
          if (!unit || (variant && !variant.is_active)) continue;
          const key = unitKey(reward.id, variantId);
          const alreadyUnit = variantQuantities.get(key) ?? 0;
          // Per-donation cap: a hard 400 across all lines of one (reward, variant)
          // (#67/#D4) — unlike the stock clip, which corrects the plan.
          if (reward.max_per_donation != null && alreadyUnit + requested > reward.max_per_donation)
            throw httpError(400, 'Reward limit per donation reached');
          // Per-account cap (#67): lifetime units of one (reward, variant) for the
          // account the claims will land on, counting EVERY claim row (reversals
          // included), units on its other pledges that can still be fulfilled,
          // and the lines staged above. Claim time rechecks as a backstop.
          if (reward.max_per_account != null) {
            const claimed = capDonor
              ? await tx.rewardClaim.count({
                  where: { donor_id: capDonor.id, reward_id: reward.id, variant_id: variantId },
                })
              : 0;
            const pending = await pendingUnits(
              tx,
              capDonor?.id ?? null,
              capEmail,
              reward.id,
              variantId,
            );
            if (claimed + pending + alreadyUnit + requested > reward.max_per_account)
              throw httpError(400, 'Reward limit per account reached');
          }
          // Stock clip: the shared pool and the variant sub-cap both apply, and
          // lines staged earlier in this request count as already claimed.
          const left = effectiveStock(
            {
              quantity_total: reward.quantity_total,
              quantity_claimed: reward.quantity_claimed + already,
            },
            variant && {
              quantity_total: variant.quantity_total,
              quantity_claimed: variant.quantity_claimed + alreadyUnit,
            },
          );
          const quantity = Math.min(requested, left === Infinity ? requested : Math.max(0, left));
          if (quantity === 0) continue;
          // A labeled CUSTOM reward requires its claim answer (#78), at staging.
          const answerError = claimAnswerError(item.data, reward);
          if (answerError) throw httpError(400, answerError);
          quantities.set(reward.id, already + quantity);
          variantQuantities.set(key, alreadyUnit + quantity);
          selection = {
            ...selection,
            quantity,
            unit_price_cents: reward.cost_cents,
            reward_type: reward.type,
            variant_id: variantId,
            amount_cents: reward.cost_cents * quantity,
          };
          corrected = { ...item, quantity, amount_cents: selection.amount_cents };
          displayLabel = rewardLineLabel(reward, variant);
        } else if (item.kind === 'TARGET') {
          const target = await tx.fundTarget.findUnique({ where: { id: item.target_id } });
          if (!target || !targetEligibility(target, channel).ok) continue;
          displayLabel = target.title;
        } else {
          if (!item.poll_id) throw httpError(400, `${item.kind} requires poll_id`);
          const poll = await tx.poll.findUnique({ where: { id: item.poll_id } });
          if (!poll || !pollEligibility(poll, channel, new Date()).ok) continue;
          if (item.kind === 'POLL_VOTE') {
            const option = await tx.pollOption.findUnique({ where: { id: item.target_id } });
            if (!option || !pollOptionEligibility(option, poll.id).ok) continue;
            displayLabel = option.label;
          } else {
            if (!pollEligibility(poll, channel, new Date(), { customEntry: true }).ok) continue;
            const data =
              typeof item.data === 'object' && item.data ? (item.data as { label?: unknown }) : {};
            const label = await cleanText(
              tx,
              data.label,
              'Entry',
              poll.max_entry_chars ?? DEFAULT_MAX_ENTRY_CHARS,
            );
            if (!label) throw httpError(400, 'POLL_CUSTOM requires a label');
            corrected = { ...item, data: { label } };
            displayLabel = label;
          }
        }
        selections.push({ ...selection, data: corrected.data ?? null });
        displayLabels.push(displayLabel);
        correctedItems.push({ ...corrected, insertion_order: selection.insertion_order });
      }
      let plan: PledgePlan;
      let autoPick: AutoPollPick | null = null;
      try {
        // The automatic poll pick (#585): computed here from live votes and
        // flags with the same shared rule the client used at review, so a
        // changed pick surfaces as the corrected review below. It is never an
        // ordinary selection (it must not be topped up past the tie limit).
        autoPick = planAutoPollPick({
          pledge_amount_cents: input.pledge_amount_cents,
          has_poll_selection: selections.some(
            (selection) => selection.kind === 'POLL_VOTE' || selection.kind === 'POLL_CUSTOM',
          ),
          comment_present: comment !== null,
          flags: {
            'auto-poll-pick': await isFeatureFlagEnabledTx(tx, 'auto-poll-pick'),
            'auto-poll-pick-with-comment': await isFeatureFlagEnabledTx(
              tx,
              'auto-poll-pick-with-comment',
            ),
          },
          polls: await tx.poll.findMany({
            where: {
              is_active: true,
              event_id: channel.event_id,
              OR: [{ channel_id: channel.id }, { channel_id: null }],
            },
            include: { options: { where: { status: 'ACTIVE' } } },
          }),
          channel,
        });
        plan = planPledge({
          pledge_amount_cents: input.pledge_amount_cents,
          selections,
          available_wallet_cents: donor?.balance_remaining ?? null,
          auto_opt_out: autoOptOut,
          auto_poll_pick: autoPick,
        });
      } catch (error) {
        throw httpError(400, (error as Error).message);
      }
      // Display names captured from the validated catalog rows at plan time.
      // They ride in the stored plan so read-only reviews never need the live
      // catalog; the exact comparison below ignores them — they are metadata,
      // not money.
      const labeledPlan: PledgePlan = {
        ...plan,
        selections: plan.selections.map((s, index) => ({
          ...s,
          label: displayLabels[index] ?? null,
        })),
        // Decided here, once, like the automatic poll pick (#585): a flag change
        // before payment must not make the receipt and the money disagree.
        comment_stops_target:
          comment !== null &&
          !selections.some((selection) => selection.kind === 'TARGET') &&
          !(await isFeatureFlagEnabledTx(tx, 'auto-target-pick-with-comment')),
      };
      if (Object.values(plan.overage_cents).some((cents) => cents > 0)) {
        throw Object.assign(httpError(400, 'Selections exceed the pledge amount in a Pool'), {
          plan: labeledPlan,
          items: correctedItems,
        });
      }
      if (!input.plan) throw httpError(400, 'The client-shown plan is required');
      // A resubmitted corrected plan carries labels back (#67); compare money
      // and structure only (planForComparison strips display metadata on both
      // sides, #585). A malformed client plan (a missing selections array, as
      // the seed demo's `plan: {}`) must fail the comparison like any mismatch,
      // never throw.
      const shownReady = Array.isArray(input.plan.selections);
      if (
        !shownReady ||
        !isDeepStrictEqual(planForComparison(input.plan as PledgePlan), planForComparison(plan))
      ) {
        throw Object.assign(
          httpError(409, 'The pledge plan changed. Confirm the corrected review.'),
          { plan: labeledPlan, items: correctedItems },
        );
      }
      if (plan.wallet_applied_cents > 0) {
        await tx.donor.update({
          where: { id: donor!.id },
          data: {
            balance_remaining: { decrement: plan.wallet_applied_cents },
            balance_held_cents: { increment: plan.wallet_applied_cents },
          },
        });
      }
      const rows = plan.selections.map((selection) => ({
        kind: selection.kind,
        target_id: selection.target_id,
        poll_id: selection.poll_id,
        variant_id: selection.variant_id,
        amount_cents: selection.amount_cents,
        quantity: selection.quantity,
        unit_price_cents: selection.unit_price_cents,
        confirmed_reward_type: selection.reward_type,
        source: 'donor',
        data: selection.data === null ? null : JSON.stringify(selection.data),
      }));
      return tx.pendingPledge.create({
        data: {
          pledge_token: crypto.randomBytes(24).toString('hex'),
          format: 'POOLED',
          draft_id: input.draft_id,
          pledge_amount_cents: plan.pledge_amount_cents,
          confirmed_plan: JSON.stringify(labeledPlan),
          new_money_cents: plan.new_money_cents,
          held_wallet_cents: plan.wallet_applied_cents,
          wallet_donor_id: donor?.id ?? null,
          wallet_hold_status: plan.wallet_applied_cents > 0 ? 'HELD' : 'NONE',
          donor_email: capEmail,
          comment,
          display_name: displayName,
          requires_shipping: plan.requires_shipping,
          channel_id: channel.id,
          expires_at: new Date(Math.floor((Date.now() + PLEDGE_TTL_MS) / 1000) * 1000),
          items: {
            create: [
              ...rows,
              ...plan.top_up_rows.map((topUp) => ({
                ...rows[topUp.selection_index]!,
                source: 'auto',
                amount_cents: topUp.amount_cents,
              })),
              // The automatic poll pick (#585): option and amount fixed here.
              // The donor's ✕ opt-out removes the money — like #516's top-ups,
              // no automatic item exists for an opted-out category.
              ...(plan.auto_poll_pick && !autoOptOut.poll
                ? [
                    {
                      kind: 'POLL_VOTE',
                      target_id: plan.auto_poll_pick.option_id,
                      poll_id: plan.auto_poll_pick.poll_id,
                      variant_id: null,
                      amount_cents: plan.auto_poll_pick.amount_cents,
                      quantity: 1,
                      unit_price_cents: null,
                      confirmed_reward_type: null,
                      source: 'auto',
                      data: null,
                    },
                  ]
                : []),
            ],
          },
        },
        include: PLEDGE_INCLUDE,
      });
    });
    return pledgeResponse(pledge);
  });
}

export interface WalletDonor {
  id: string;
  email: string;
  balance_remaining: number;
  magic_token: string | null;
}

// Coalesce local double clicks. Cross-process retries use the persisted request
// and Stripe's same-token key; neither the lock nor a DB transaction spans Stripe.
const checkoutCreates = new Map<
  string,
  Promise<{ donate_url: string | null; checkout_session_id: string | null }>
>();

/** Use confirmed funding only. No fresh Wallet discount at checkout. */
export async function createCheckoutForPledge(
  pledgeToken: string,
  donor?: WalletDonor | null,
  _email?: string | null,
) {
  const current = await prisma.pendingPledge.findUnique({ where: { pledge_token: pledgeToken } });
  if (!current) throw httpError(404, 'Pledge not found');
  if (current.wallet_donor_id && current.wallet_donor_id !== donor?.id)
    throw httpError(403, 'This pledge belongs to another donor session');
  const running = checkoutCreates.get(pledgeToken);
  if (running) return running;
  const operation = checkoutForPledge(pledgeToken, donor);
  checkoutCreates.set(pledgeToken, operation);
  try {
    return await operation;
  } finally {
    if (checkoutCreates.get(pledgeToken) === operation) checkoutCreates.delete(pledgeToken);
  }
}

async function checkoutForPledge(pledgeToken: string, donor?: WalletDonor | null) {
  const pledge = await prisma.$transaction(async (tx) => {
    const stored = await tx.pendingPledge.findUniqueOrThrow({
      where: { pledge_token: pledgeToken },
      include: PLEDGE_INCLUDE,
    });
    if (stored.format !== 'POOLED') throw httpError(409, 'Legacy pledges are read-only');
    if (
      stored.checkout_session_id ||
      (stored.status !== 'OPEN' && !stored.checkout_requested_at) ||
      stored.new_money_cents === 0 ||
      !isStripeConfigured()
    )
      return stored;
    if (stored.checkout_requested_at) {
      if (Date.now() - stored.checkout_requested_at.getTime() >= 24 * 60 * 60 * 1000)
        throw httpError(409, 'Checkout creation is unresolved. Check Stripe before continuing.');
      return stored;
    }
    // Stripe requires at least 30 minutes to create a Session. Never extend the
    // immutable two-hour deadline to make a delayed first checkout possible.
    if (stored.expires_at.getTime() < Date.now() + 30 * 60 * 1000)
      throw httpError(409, 'Checkout deadline is too close. Cancel this pledge before editing.');
    // The frozen request carries the receipt line item and the shipping list,
    // so the Event name and the item labels are resolved here, once, with it
    // (#401). Retries replay both verbatim.
    const channel = stored.channel_id
      ? await tx.channel.findUnique({
          where: { id: stored.channel_id },
          select: { event: { select: { name: true } } },
        })
      : null;
    const plan = stored.confirmed_plan ? (JSON.parse(stored.confirmed_plan) as PledgePlan) : null;
    const shippingItems = await pledgeShippingItems(tx, plan);
    const request = pledgeCheckoutRequest({
      pledgeToken,
      amountCents: stored.new_money_cents!,
      email: stored.donor_email,
      requiresShipping: stored.requires_shipping,
      expiresAt: stored.expires_at,
      eventName: channel?.event.name ?? null,
      items: shippingItems,
      description: shippingListDescription(shippingItems),
    });
    return tx.pendingPledge.update({
      where: { id: stored.id },
      data: {
        checkout_requested_at: new Date(),
        checkout_request: JSON.stringify(request),
      },
      include: PLEDGE_INCLUDE,
    });
  });
  if (pledge.checkout_session_id || (pledge.status !== 'OPEN' && !pledge.checkout_requested_at)) {
    return {
      donate_url: pledgeResponse(pledge).donate_url,
      checkout_session_id: pledge.checkout_session_id,
    };
  }
  if (pledge.new_money_cents === 0) {
    if (!donor) throw httpError(403, 'Wallet funding requires a donor session');
    await intakeDonation({ source: 'wallet', pledge, donor });
    const baseUrl = process.env.APP_BASE_URL || 'http://localhost:5173';
    return { donate_url: `${baseUrl}/pledge/${pledgeToken}`, checkout_session_id: null };
  }
  if (!isStripeConfigured()) {
    if (pledge.requires_shipping)
      throw httpError(
        503,
        'Physical rewards require Stripe checkout to collect a shipping address',
      );
    return { donate_url: null, checkout_session_id: null };
  }
  const session = await createCheckoutSession(
    {
      pledgeToken,
      amountCents: pledge.new_money_cents!,
      email: pledge.donor_email,
      requiresShipping: pledge.requires_shipping,
      expiresAt: pledge.expires_at,
    },
    JSON.parse(pledge.checkout_request!) as Stripe.Checkout.SessionCreateParams,
  );
  await prisma.pendingPledge.updateMany({
    where: { id: pledge.id, checkout_session_id: null },
    data: {
      checkout_session_id: session.id,
      checkout_url: session.url ?? null,
      checkout_session_status: session.status ?? 'unknown',
      payment_status: session.payment_status ?? null,
    },
  });
  // A cached create response can already be paid/processing/expired. Bind its
  // identity first, then use the same reconciliation as a webhook, outside tx.
  if (session.status === 'complete' || session.status === 'expired') {
    const { reconcileCheckoutNotification } = await import('./checkout.js');
    await reconcileCheckoutNotification(
      session.status === 'expired' ? 'checkout.session.expired' : 'checkout.session.completed',
      session,
    );
  }
  const latest = await prisma.pendingPledge.findUniqueOrThrow({
    where: { id: pledge.id },
    include: PLEDGE_INCLUDE,
  });
  if (latest.checkout_session_id !== session.id)
    throw httpError(409, 'Checkout Session identity changed');
  return {
    donate_url: pledgeResponse(latest).donate_url,
    checkout_session_id: latest.checkout_session_id,
  };
}
