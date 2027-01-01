import type { Prisma } from '@prisma/client';
import {
  DEFAULT_MAX_ENTRY_CHARS,
  MIN_SPEND_CENTS,
  claimAnswerError,
  effectiveStock,
  targetEligibility,
  isAvailableOn,
  pollEligibility,
  pollOptionEligibility,
  sameVariant,
  sellableUnits,
  unitKey,
  type ClaimData,
  type PoolCategory,
} from '@dono/shared';
import { httpError } from '../lib/httpError.js';
import { assertEventAcceptsSpend } from './events.js';
import {
  assertNoRequestedPaymentRefundTx,
  categoryBudgetRemainingCents,
  liveClaimWhere,
  readDonationAccountingTx,
  requestedPaymentRefundWhere,
} from './poolAccounting.js';
import { textWordTokens } from './blockedWords.js';
import { isFeatureFlagEnabledTx } from './featureFlags.js';

type Tx = Prisma.TransactionClient;

/** Site-wide kill switch over each poll's own `auto_approve` write-in setting. */
const AUTO_APPROVE_CUSTOM_ENTRIES = 'auto-approve-custom-entries';

/**
 * A direct Wallet spend by the donor. It targets one active Channel and may fund
 * only an incentive available on it (ADR-0012); the module checks that scope
 * before any write, so a caller cannot skip it.
 */
export interface WalletSpend {
  mode: 'wallet';
  /** Unvalidated request value; the scope check rejects anything but an active Channel id. */
  channel_id: unknown;
}

/**
 * Legacy pledge fulfillment (no pledge amount, ADR-0011): debits the Wallet and
 * links the rows to the new donation. The Channel was fixed when the pledge was made.
 */
export interface LegacyPledgeSpend {
  mode: 'legacy_pledge';
  donation_id: string;
}

/** Pool fulfillment draws from this donation, never from the available Wallet. */
export interface PoolSpend {
  mode: 'pool';
  donation_id: string;
  source: 'donor' | 'auto';
  /** Portion of a donor-directed line that came from automatic redistribution. */
  auto_cents?: number;
  unit_price_cents?: number;
  confirmed_reward_type?: string;
}

/** Trusted credit funding is separate from initial fulfillment and available Wallet. */
export interface CreditSpend {
  mode: 'credit';
  source: 'donor';
  /** The source donation of a poll/target row; null for a whole reward entitlement. */
  donation_id: string | null;
  event_id: string;
  batch_id: string;
  funding: { credit_id: string; amount_cents: number }[];
  auto_cents?: never;
  unit_price_cents?: number;
  confirmed_reward_type?: string;
}
type PooledSpend = PoolSpend | CreditSpend;
/** Every spend names where its money comes from: Wallet, a donation's own Pool, or Pool credit. */
export type SpendFunding = WalletSpend | LegacyPledgeSpend | PoolSpend | CreditSpend;

function pooledOf(funding: SpendFunding): PooledSpend | undefined {
  return funding.mode === 'pool' || funding.mode === 'credit' ? funding : undefined;
}

function donationIdOf(funding: SpendFunding): string | null {
  return funding.mode === 'wallet' ? null : funding.donation_id;
}

async function linkCreditTx(
  tx: Tx,
  pool: PooledSpend | undefined,
  target: { claim_id?: string; vote_id?: string; contribution_id?: string },
) {
  if (pool?.mode === 'credit')
    await tx.poolCreditRedemption.createMany({
      data: pool.funding.map((row) => ({ ...row, batch_id: pool.batch_id, ...target })),
    });
}

function allocationRows(cents: number, pool?: PooledSpend) {
  const auto = pool?.auto_cents ?? 0;
  if (!Number.isInteger(auto) || auto < 0 || auto > cents)
    throw httpError(400, 'Invalid auto allocation');
  return [
    ...(cents > auto ? [{ amount_cents: cents - auto, source: pool?.source ?? 'donor' }] : []),
    ...(auto > 0 ? [{ amount_cents: auto, source: 'auto' }] : []),
  ];
}

async function fundSpend(
  tx: Tx,
  donorId: string,
  donationId: string | null,
  category: PoolCategory,
  cents: number,
  incentive: { channel_id: string | null; event_id: string },
  pool?: PooledSpend,
) {
  if (pool?.mode === 'credit') {
    const batch = await tx.poolCreditBatch.findUnique({ where: { id: pool.batch_id } });
    const event = await tx.event.findUnique({ where: { id: pool.event_id } });
    if (
      !batch ||
      batch.donor_id !== donorId ||
      batch.event_id !== pool.event_id ||
      !event ||
      event.ended_at ||
      incentive.event_id !== pool.event_id
    )
      throw httpError(409, 'Invalid credit Event or target');
    if (
      !pool.funding.length ||
      new Set(pool.funding.map((row) => row.credit_id)).size !== pool.funding.length ||
      pool.funding.reduce((sum, row) => sum + row.amount_cents, 0) !== cents
    )
      throw httpError(400, 'Invalid credit funding');
    for (const component of pool.funding) {
      const credit = await tx.poolCredit.findUnique({
        where: { id: component.credit_id },
        include: {
          donation: {
            select: {
              donor_id: true,
              event_id: true,
              pledge_amount_cents: true,
              status: true,
              payment_refunds: { where: requestedPaymentRefundWhere, select: { id: true } },
            },
          },
        },
      });
      if (
        !credit ||
        credit.category !== category ||
        credit.donation.donor_id !== donorId ||
        credit.donation.event_id !== pool.event_id ||
        credit.donation.pledge_amount_cents === null ||
        !['COMPLETED', 'REFUNDED'].includes(credit.donation.status) ||
        credit.donation.payment_refunds.length ||
        !Number.isSafeInteger(component.amount_cents) ||
        component.amount_cents <= 0 ||
        credit.remaining_cents < component.amount_cents ||
        (donationId && donationId !== credit.donation_id)
      )
        throw httpError(409, 'Pool credit changed or source unavailable; refresh and review');
      const accounting = await readDonationAccountingTx(tx, credit.donation_id);
      if (
        categoryBudgetRemainingCents(
          accounting.pools[category],
          accounting.pledge_amount_cents!,
          accounting.failed_payment_wallet_credit_cents,
        ) < 0
      )
        throw httpError(409, 'Source category budget is inconsistent');
      await tx.poolCredit.update({
        where: { id: credit.id },
        data: { remaining_cents: { decrement: component.amount_cents } },
      });
    }
    return;
  }
  if (!pool) {
    const donor = await tx.donor.findUnique({ where: { id: donorId } });
    if (!donor || donor.balance_remaining < cents) throw httpError(400, 'Insufficient balance');
    await tx.donor.update({
      where: { id: donorId },
      data: { balance_remaining: { decrement: cents } },
    });
    return;
  }
  if (!donationId) throw httpError(400, 'Pool spend requires a source donation');
  // ADR-0011 §5: a REQUESTED Payment refund freezes the donation's money.
  await assertNoRequestedPaymentRefundTx(tx, donationId);
  const donation = await tx.donation.findUnique({ where: { id: donationId } });
  if (
    !donation ||
    donation.pledge_amount_cents === null ||
    donation.donor_id !== donorId ||
    donation.status !== 'COMPLETED'
  ) {
    throw httpError(400, 'Invalid Pool source donation');
  }
  // ADR-0012: the donation's Channel, or a shared incentive of its Event.
  if (
    incentive.event_id !== donation.event_id ||
    (incentive.channel_id !== null && incentive.channel_id !== donation.channel_id)
  )
    throw httpError(400, 'Incentive belongs to another Channel');
  const accounting = await readDonationAccountingTx(tx, donationId);
  const budget = accounting.pools[category];
  if (
    categoryBudgetRemainingCents(
      budget,
      donation.pledge_amount_cents,
      donation.failed_payment_wallet_credit_cents,
    ) < cents
  ) {
    throw httpError(400, 'Pool budget exceeded or reserved');
  }
}

const WALLET_SPEND_TARGET = { reward: 'Reward', poll: 'Poll', target: 'Target' } as const;

/**
 * A direct Wallet spend targets one active Channel and may fund only an
 * incentive available on it, like a pledge (ADR-0012). Every spend function runs
 * it first for `mode: 'wallet'`. A missing incentive is left to the spend's 404.
 */
async function assertWalletSpendScopeTx(
  tx: Tx,
  channelId: unknown,
  kind: keyof typeof WALLET_SPEND_TARGET,
  incentiveId: string,
) {
  if (!channelId || typeof channelId !== 'string') throw httpError(400, 'channel_id is required');
  const channel = await tx.channel.findUnique({ where: { id: channelId } });
  if (!channel || !channel.is_active) throw httpError(404, 'Channel not found or inactive');
  // A non-active Event accepts no Wallet money (#396); pool-credit apply is the
  // carve-out and does not run this check.
  await assertEventAcceptsSpend(tx, channel.event_id);
  const where = { where: { id: incentiveId } };
  const incentive =
    kind === 'reward'
      ? await tx.reward.findUnique(where)
      : kind === 'poll'
        ? await tx.poll.findUnique(where)
        : await tx.fundTarget.findUnique(where);
  if (incentive && !isAvailableOn(incentive, channel))
    throw httpError(400, `${WALLET_SPEND_TARGET[kind]} is not available on this Channel`);
}

/** Entry check shared by every spend: the Wallet scope applies before any read or write. */
async function beginSpendTx(
  tx: Tx,
  funding: SpendFunding,
  kind: keyof typeof WALLET_SPEND_TARGET,
  incentiveId: string,
) {
  if (funding.mode === 'wallet')
    await assertWalletSpendScopeTx(tx, funding.channel_id, kind, incentiveId);
}

function validateCents(cents: number, pool?: PooledSpend) {
  const minimum = pool ? 1 : MIN_SPEND_CENTS;
  if (!Number.isSafeInteger(cents) || cents < minimum)
    throw httpError(400, `amount_cents (min ${minimum}) required`);
  allocationRows(cents, pool);
}

/**
 * The donor's claimed units per sellable unit, keyed by `unitKey`: cap
 * accounting counts EVERY RewardClaim row of the unit — a reversal frees
 * stock, never the donor's lifetime quota (#67).
 */
export async function claimedUnitsByDonorTx(tx: Tx, donorId: string): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (const row of await tx.rewardClaim.groupBy({
    by: ['reward_id', 'variant_id'],
    where: { donor_id: donorId },
    _count: { _all: true },
  })) {
    counts.set(unitKey(row.reward_id, row.variant_id), row._count._all);
  }
  return counts;
}

export async function claimRewardTx(
  tx: Tx,
  donorId: string,
  rewardId: string,
  variantId: string | null,
  claimData: ClaimData | null | undefined,
  quantity: number,
  funding: SpendFunding,
) {
  await beginSpendTx(tx, funding, 'reward', rewardId);
  const pool = pooledOf(funding);
  const donationId = donationIdOf(funding);
  if (!Number.isInteger(quantity) || quantity < 1)
    throw httpError(400, 'quantity must be a positive integer');
  const reward = await tx.reward.findUnique({
    where: { id: rewardId },
    include: { variants: true },
  });
  if (!reward || !reward.is_active) throw httpError(404, 'Reward not found');
  // Unit identity (#67): the reward sells one unit per variant row; a variant-
  // less reward sells only its base unit, and a named variant must be one of
  // this reward's active rows.
  const unit = sellableUnits(reward).find((u) => sameVariant(u.variant?.id, variantId));
  const variant = unit?.variant ?? null;
  if (!unit || (variant && !variant.is_active))
    throw httpError(400, variantId ? 'Reward variant unavailable' : 'Reward variant required');
  // A labeled CUSTOM reward requires its claim answer (#78). Creation only:
  // historical claims with blank answers are never rewritten.
  const answerError = claimAnswerError(claimData, reward);
  if (answerError) throw httpError(400, answerError);
  if (reward.type === 'PHYSICAL' && !pool)
    throw httpError(400, 'Physical rewards require a cash-funded pledge through Stripe checkout');
  // The shared pool and the variant sub-cap both bound the unit (#67/Q1).
  if (effectiveStock(reward, variant) < quantity) throw httpError(400, 'Reward sold out');
  // Quantity caps (#67), per sellable unit (reward, variant): lifetime, and
  // both counts include EVERY claim row of the unit — a reversal frees stock,
  // never the donor's quota (the issue asks for the donor's existing rows).
  // All reads run on the tx client.
  const unitWhere = { reward_id: rewardId, variant_id: variant?.id ?? null };
  if (reward.max_per_donation != null) {
    const prior = donationId
      ? await tx.rewardClaim.count({ where: { donation_id: donationId, ...unitWhere } })
      : 0;
    if (prior + quantity > reward.max_per_donation)
      throw httpError(400, 'Reward limit per donation reached');
  }
  if (reward.max_per_account != null) {
    const claimed = await tx.rewardClaim.count({ where: { donor_id: donorId, ...unitWhere } });
    if (claimed + quantity > reward.max_per_account)
      throw httpError(400, 'Reward limit per account reached');
  }
  const unitPrice = pool ? pool.unit_price_cents : reward.cost_cents;
  if (!Number.isSafeInteger(unitPrice) || unitPrice! < (pool ? 1 : 0))
    throw httpError(400, 'Confirmed reward price required');
  if (pool && (pool.source !== 'donor' || pool.confirmed_reward_type !== reward.type))
    throw httpError(400, 'Reward type changed after confirmation');
  const totalCost = unitPrice! * quantity;
  if (
    pool?.mode === 'credit' &&
    (reward.type === 'PHYSICAL' ||
      reward.cost_cents !== unitPrice ||
      donationId !== null ||
      quantity !== 1)
  )
    throw httpError(409, 'Credit reward price/type changed or invalid whole entitlement');
  if (pool) validateCents(totalCost, pool);
  if (pool && pool.confirmed_reward_type === 'PHYSICAL') {
    const donation = donationId
      ? await tx.donation.findUnique({ where: { id: donationId } })
      : null;
    const confirmed = donationId
      ? await tx.pendingPledge.findUnique({
          where: { fulfilled_by_donation_id: donationId },
          select: {
            new_money_cents: true,
            items: { where: { confirmed_reward_type: 'PHYSICAL' }, select: { target_id: true } },
          },
        })
      : null;
    // Classify prior claims by CONFIRMED types, not a catalog type that may have
    // changed since payment. An unlinked Pool source conservatively counts all claims.
    const physical = await tx.rewardClaim.aggregate({
      where: {
        donation_id: donationId,
        ...liveClaimWhere(),
        ...(confirmed ? { reward_id: { in: confirmed.items.map((item) => item.target_id) } } : {}),
      },
      _sum: { amount_cents: true },
    });
    if (
      !donation ||
      totalCost + (physical._sum.amount_cents ?? 0) >
        Math.min(donation.amount_cents, confirmed?.new_money_cents ?? donation.amount_cents)
    )
      throw httpError(400, 'Physical rewards exceed confirmed new money');
  }
  await fundSpend(tx, donorId, donationId, 'reward', totalCost, reward, pool);
  // One row per unit; price is the confirmed allocation, never the live price.
  const claimIds: string[] = [];
  for (let index = 0; index < quantity; index++) {
    const claim = await tx.rewardClaim.create({
      data: {
        reward_id: reward.id,
        variant_id: variant?.id ?? null,
        donor_id: donorId,
        claim_data: JSON.stringify(claimData || {}),
        status: 'PENDING',
        amount_cents: unitPrice!,
        donation_id: donationId,
      },
    });
    claimIds.push(claim.id);
    await linkCreditTx(tx, pool, { claim_id: claim.id });
  }
  await tx.reward.update({
    where: { id: reward.id },
    data: { quantity_claimed: { increment: quantity } },
  });
  if (variant)
    await tx.rewardVariant.update({
      where: { id: variant.id },
      data: { quantity_claimed: { increment: quantity } },
    });
  return { cost: totalCost, claim_ids: claimIds };
}

export async function votePollTx(
  tx: Tx,
  donorId: string,
  pollId: string,
  pollOptionId: string,
  cents: number,
  funding: SpendFunding,
) {
  await beginSpendTx(tx, funding, 'poll', pollId);
  const pool = pooledOf(funding);
  const donationId = donationIdOf(funding);
  validateCents(cents, pool);
  const poll = await tx.poll.findUnique({ where: { id: pollId } });
  const open = poll && pollEligibility(poll, undefined);
  if (!poll || (open?.ok === false && open.reason === 'inactive'))
    throw httpError(404, 'Poll not found or inactive');
  if (open?.ok === false) throw httpError(400, 'Poll has ended');
  const option = await tx.pollOption.findUnique({ where: { id: pollOptionId } });
  const fundable = option && pollOptionEligibility(option, poll.id);
  if (!option || (fundable?.ok === false && fundable.reason === 'wrong_poll'))
    throw httpError(404, 'Option not found');
  if (fundable?.ok === false) throw httpError(400, 'Option was rejected');
  await fundSpend(tx, donorId, donationId, 'poll', cents, poll, pool);
  const voteIds: string[] = [];
  for (const row of allocationRows(cents, pool)) {
    const vote = await tx.pollVote.create({
      data: {
        ...row,
        poll_id: poll.id,
        poll_option_id: pollOptionId,
        donor_id: donorId,
        donation_id: donationId,
      },
    });
    voteIds.push(vote.id);
    await linkCreditTx(tx, pool, { vote_id: vote.id });
  }
  // Pending write-ins reserve their intended share but do not enter public tallies.
  if (option.status === 'PENDING_APPROVAL') return { cost: cents, vote_ids: voteIds };
  await tx.pollOption.update({
    where: { id: pollOptionId },
    data: { votes_cents: { increment: cents } },
  });
  await tx.poll.update({
    where: { id: poll.id },
    data: { total_votes_cents: { increment: cents } },
  });
  return { cost: cents, vote_ids: voteIds };
}

/** Shared live text policy for eligibility classification and funded write-ins. */
export async function customEntryTextErrorTx(
  tx: Tx,
  text: string,
  maxEntryChars: number | null,
): Promise<string | null> {
  const effectiveMax = maxEntryChars ?? DEFAULT_MAX_ENTRY_CHARS;
  if (text.length > effectiveMax) return `Entry exceeds maximum of ${effectiveMax} characters`;
  const blockedWords = await tx.blockedWord.findMany();
  const words = textWordTokens(text);
  for (const blocked of blockedWords) {
    if (words.has(blocked.word.toLowerCase()))
      return `Entry contains blocked word: "${blocked.word}"`;
  }
  return null;
}

/** A funded write-in reserves funds now; approval alone moves them into tallies. */
export async function proposeCustomEntryTx(
  tx: Tx,
  donorId: string,
  pollId: string,
  label: string,
  cents: number,
  funding: SpendFunding,
) {
  await beginSpendTx(tx, funding, 'poll', pollId);
  const pool = pooledOf(funding);
  const donationId = donationIdOf(funding);
  validateCents(cents, pool);
  const trimmed = (label || '').trim();
  if (!trimmed) throw httpError(400, 'label is required');
  const poll = await tx.poll.findUnique({ where: { id: pollId } });
  const open = poll && pollEligibility(poll, undefined, new Date(), { customEntry: true });
  if (!poll || (open?.ok === false && open.reason === 'inactive'))
    throw httpError(404, 'Poll not found or inactive');
  if (open?.ok === false && open.reason === 'custom_entries_closed')
    throw httpError(400, 'This poll does not allow custom entries');
  if (open?.ok === false) throw httpError(400, 'Poll has ended');
  const textError = await customEntryTextErrorTx(tx, trimmed, poll.max_entry_chars);
  if (textError) throw httpError(400, textError);
  await fundSpend(tx, donorId, donationId, 'poll', cents, poll, pool);
  const autoApprove =
    poll.auto_approve && (await isFeatureFlagEnabledTx(tx, AUTO_APPROVE_CUSTOM_ENTRIES));
  const optionStatus = autoApprove ? 'ACTIVE' : 'PENDING_APPROVAL';
  const entry = await tx.pollCustomEntry.create({
    data: {
      poll_id: poll.id,
      donor_id: donorId,
      label: trimmed,
      status: autoApprove ? 'APPROVED' : 'PENDING',
    },
  });
  const option = await tx.pollOption.create({
    data: {
      poll_id: poll.id,
      label: trimmed,
      status: optionStatus,
      votes_cents: autoApprove ? cents : 0,
      custom_entry_id: entry.id,
    },
  });
  await tx.pollVote.createMany({
    data: allocationRows(cents, pool).map((row) => ({
      ...row,
      poll_id: poll.id,
      poll_option_id: option.id,
      donor_id: donorId,
      donation_id: donationId,
    })),
  });
  if (autoApprove)
    await tx.poll.update({
      where: { id: poll.id },
      data: { total_votes_cents: { increment: cents } },
    });
  return { cost: cents, option, entry, status: optionStatus };
}

/** Live money a target can still take. Never negative, never from a stale flag (#201). */
export function targetRemainingCents(target: { target_cents: number; current_cents: number }) {
  return Math.max(0, target.target_cents - target.current_cents);
}

export interface TargetSplit {
  donor: number;
  auto: number;
}

/**
 * Write one target contribution with an exact donor/auto split. The amount is
 * capped at the target's live remaining need inside this write, so no caller can
 * overfill a target (#201). Returns the cents actually placed; money that did not
 * fit stays with the caller (Unused pool money, Pool credit, or the chain).
 */
export async function contributeTargetSplitTx(
  tx: Tx,
  donorId: string,
  targetId: string,
  split: TargetSplit,
  funding: SpendFunding,
) {
  await beginSpendTx(tx, funding, 'target', targetId);
  const pool = pooledOf(funding);
  const donationId = donationIdOf(funding);
  const cents = split.donor + split.auto;
  if (
    !Number.isSafeInteger(split.donor) ||
    !Number.isSafeInteger(split.auto) ||
    split.donor < 0 ||
    split.auto < 0
  )
    throw httpError(400, 'Invalid target allocation');
  if (cents === 0) return { cost: 0, contribution_ids: [] };
  validateCents(cents, pool);
  const target = await tx.fundTarget.findUnique({ where: { id: targetId } });
  // Credit batches validate the WHOLE selection against open targets before
  // mutation. An earlier source component may complete this same selection.
  const fundable = target && targetEligibility(target, undefined);
  if (
    !target ||
    (fundable?.ok === false && !(fundable.reason === 'complete' && pool?.mode === 'credit'))
  )
    throw httpError(404, 'Target not found, inactive, or complete');
  const placed = Math.min(cents, targetRemainingCents(target));
  if (placed === 0) return { cost: 0, contribution_ids: [] };
  // Donor-chosen money is placed before automatic money; the dropped auto money
  // is returned to the pool, where the chain decides where it continues.
  const auto = Math.max(0, placed - Math.min(split.donor, placed));
  const placedPool: PooledSpend | undefined =
    pool?.mode === 'credit'
      ? { ...pool, funding: truncateFunding(pool.funding, placed) }
      : pool && { ...pool, auto_cents: auto };
  await fundSpend(tx, donorId, donationId, 'target', placed, target, placedPool);
  const contributionIds: string[] = [];
  for (const row of allocationRows(placed, placedPool)) {
    const contribution = await tx.fundContribution.create({
      data: { ...row, target_id: target.id, donor_id: donorId, donation_id: donationId },
    });
    contributionIds.push(contribution.id);
    await linkCreditTx(tx, placedPool, { contribution_id: contribution.id });
  }
  await tx.fundTarget.update({
    where: { id: target.id },
    data: {
      current_cents: { increment: placed },
      is_complete: target.current_cents + placed >= target.target_cents,
    },
  });
  return { cost: placed, contribution_ids: contributionIds };
}

/** Oldest-first credit is drawn by the caller; drop the tail that this write cannot take. */
function truncateFunding(funding: CreditSpend['funding'], cents: number) {
  const rows: CreditSpend['funding'] = [];
  let left = cents;
  for (const component of funding) {
    if (left <= 0) break;
    const amount = Math.min(left, component.amount_cents);
    rows.push({ ...component, amount_cents: amount });
    left -= amount;
  }
  return rows;
}

/** A pool or Wallet target spend, split by its optional automatic part. */
export async function contributeTargetTx(
  tx: Tx,
  donorId: string,
  targetId: string,
  cents: number,
  funding: SpendFunding,
) {
  const auto = pooledOf(funding)?.auto_cents ?? 0;
  return contributeTargetSplitTx(tx, donorId, targetId, { donor: cents - auto, auto }, funding);
}
