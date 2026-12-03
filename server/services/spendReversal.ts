import type { Prisma } from '@prisma/client';
import { httpError } from '../lib/httpError.js';
import type { DonationPublisher } from './webhooks/donationPublisher.js';
import {
  assertSpendSourcesTx,
  spendFundingDonationIdsTx,
  reverseClaimRowTx,
  reverseContributionRowTx,
  reverseVoteRowTx,
  returnRowFundingTx,
  rowReturnPreviewTx,
} from './reversalPolicy.js';

type Tx = Prisma.TransactionClient;

/** Refusals shared by every spend kind; `status` only exists on claims. */
function assertReversibleState(
  label: string,
  row: { reversed_at: Date | null; status?: string },
): void {
  if (row.reversed_at || row.status === 'REVERSED')
    throw httpError(409, `${label} already reversed`);
  if (row.status === 'CANCELLING') throw httpError(409, 'Claim has a Payment refund in progress');
  if (row.status !== undefined && row.status !== 'PENDING')
    throw httpError(
      409,
      'Only pending claims can be reversed; mark fulfilled claims pending first',
    );
}

/**
 * The one row-reversal plan: loads the row, resolves its funding donations and applies every
 * refusal. Preview and commit both consume it, so they cannot disagree. Refusal order:
 * 404 donor; 400 invalid spend_type; 404 row; 409 payment-refund freeze or charged-back
 * source; 409 already reversed / refund in progress / not pending.
 */
export async function planSpendReversalTx(
  tx: Tx,
  donorId: string,
  spendType: string,
  spendId: string,
) {
  if (!(await tx.donor.findUnique({ where: { id: donorId }, select: { id: true } })))
    throw httpError(404, 'Donor not found');
  const owned = <T extends { donor_id: string }>(row: T | null, label: string): T => {
    if (!row || row.donor_id !== donorId) throw httpError(404, `${label} not found`);
    return row;
  };
  const plan = async <
    T extends {
      id: string;
      donation_id: string | null;
      amount_cents: number;
      reversed_at: Date | null;
    },
  >(
    row: T,
    category: 'reward' | 'poll' | 'goal',
    label: string,
    reason: string,
  ) => {
    const donationIds = await spendFundingDonationIdsTx(tx, category, row);
    await assertSpendSourcesTx(tx, donationIds);
    assertReversibleState(label, row as T & { status?: string });
    return { row, category, reason, donationIds };
  };
  if (spendType === 'claim') {
    const row = owned(await tx.rewardClaim.findUnique({ where: { id: spendId } }), 'Claim');
    return {
      kind: 'claim' as const,
      ...(await plan(row, 'reward', 'Claim', 'Reversed reward claim')),
    };
  }
  if (spendType === 'vote') {
    const row = owned(await tx.pollVote.findUnique({ where: { id: spendId } }), 'Vote');
    return { kind: 'vote' as const, ...(await plan(row, 'poll', 'Vote', 'Reversed poll vote')) };
  }
  if (spendType === 'contribution') {
    const row = owned(
      await tx.fundContribution.findUnique({ where: { id: spendId } }),
      'Contribution',
    );
    return {
      kind: 'contribution' as const,
      ...(await plan(row, 'goal', 'Contribution', 'Reversed fund contribution')),
    };
  }
  throw httpError(400, 'Invalid spend_type. Must be claim, vote, or contribution');
}

/** Read-only destination projection of the shared plan. Mutation re-plans inside its own tx. */
export async function previewSpendReversalTx(tx: Tx, donorId: string, kind: string, id: string) {
  const plan = await planSpendReversalTx(tx, donorId, kind, id);
  return { destinations: await rowReturnPreviewTx(tx, plan.row, plan.category) };
}

/** Shared read/mutation guard checks EVERY funding source, including credit-backed claims. */
export async function claimStatusReasonTx(tx: Tx, claimId: string): Promise<string | null> {
  const claim = await tx.rewardClaim.findUnique({ where: { id: claimId } });
  if (!claim) throw httpError(404, 'Claim not found');
  try {
    await assertSpendSourcesTx(tx, await spendFundingDonationIdsTx(tx, 'reward', claim));
    if (claim.reversed_at || !['PENDING', 'FULFILLED'].includes(claim.status))
      return 'Only pending or fulfilled claims can change status';
    return null;
  } catch (error) {
    if (error instanceof Error && 'status' in error) return error.message;
    throw error;
  }
}

/** Only live PENDING <-> FULFILLED transitions, never resurrection of a reversed claim. */
export async function setClaimStatusTx(
  tx: Tx,
  claimId: string,
  status: string,
  publisher: DonationPublisher,
) {
  if (!['PENDING', 'FULFILLED'].includes(status)) throw httpError(400, 'Invalid status');
  const claim = await tx.rewardClaim.findUnique({ where: { id: claimId } });
  if (!claim) throw httpError(404, 'Claim not found');
  const disabled = await claimStatusReasonTx(tx, claimId);
  if (disabled) throw httpError(409, disabled);
  const ids = await spendFundingDonationIdsTx(tx, 'reward', claim);
  const before = await publisher.snapshot(ids);
  const result = await tx.rewardClaim.update({
    where: { id: claimId },
    data: { status },
    include: { reward: true },
  });
  await publisher.publish(ids, before);
  return result;
}

export async function acknowledgeChargebackClaimTx(
  tx: Tx,
  claimId: string,
  actor: string,
  note?: string,
) {
  if (note !== undefined && typeof note !== 'string')
    throw httpError(400, 'Invalid acknowledgement note');
  const claim = await tx.rewardClaim.findUnique({ where: { id: claimId } });
  if (!claim) throw httpError(404, 'Claim not found');
  if (!claim.chargeback_flagged_at || claim.status !== 'FULFILLED')
    throw httpError(409, 'Claim has no shipped chargeback flag');
  return tx.rewardClaim.update({
    where: { id: claimId },
    data: {
      chargeback_flagged_at: null,
      chargeback_acknowledged_at: new Date(),
      chargeback_acknowledged_by: actor,
      chargeback_acknowledgement_note: note?.trim() || null,
    },
  });
}

/** Call inside the caller's transaction; eligibility is never read before it starts. */
export async function reverseSpendTx(
  tx: Tx,
  donorId: string,
  spendType: string,
  spendId: string,
  actor: string,
  publisher: DonationPublisher,
) {
  const plan = await planSpendReversalTx(tx, donorId, spendType, spendId);
  const before = await publisher.snapshot(plan.donationIds);
  await returnRowFundingTx(tx, plan.row, plan.category, actor, plan.reason);
  if (plan.kind === 'claim') await reverseClaimRowTx(tx, plan.row, actor);
  else if (plan.kind === 'vote') await reverseVoteRowTx(tx, plan.row, actor);
  else await reverseContributionRowTx(tx, plan.row, actor);
  await publisher.publish(plan.donationIds, before);
}
