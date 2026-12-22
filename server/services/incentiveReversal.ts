import type { Prisma } from '@prisma/client';
import { httpError } from '../lib/httpError.js';
import type { DonationPublisher } from './webhooks/donationPublisher.js';
import { assertNoRequestedPaymentRefundTx, liveRowWhere } from './poolAccounting.js';
import {
  decrementPollTalliesTx,
  returnRowFundingTx,
  rowReturnPreviewTx,
} from './reversalPolicy.js';
import type { ReversalDestination } from './reversalPolicy.js';

type Tx = Prisma.TransactionClient;

/** Approval shares the rejection transaction boundary so neither can act on stale funding. */
export async function moderateCustomEntryTx(
  tx: Tx,
  entryId: string,
  status: 'APPROVED' | 'REJECTED',
  actor: string,
  publisher: DonationPublisher,
) {
  const entry = await tx.pollCustomEntry.findUnique({ where: { id: entryId } });
  if (!entry) throw httpError(404, 'Entry not found');
  if (entry.status !== 'PENDING') throw httpError(400, 'Only pending entries can be moderated');
  const option = await tx.pollOption.findUnique({ where: { custom_entry_id: entry.id } });
  if (!option) throw httpError(404, 'Associated poll option not found');
  const votes = await tx.pollVote.findMany({
    where: { poll_option_id: option.id, ...liveRowWhere() },
    orderBy: { created_at: 'desc' },
  });
  if (!votes.length) throw httpError(404, 'Associated funding vote not found');
  if (option.status !== 'PENDING_APPROVAL') {
    throw httpError(400, 'Only pending entries can be moderated');
  }

  for (const id of new Set(votes.flatMap((vote) => (vote.donation_id ? [vote.donation_id] : []))))
    await assertNoRequestedPaymentRefundTx(tx, id);
  return publisher.republishSpend('poll', votes, async () => {
    if (status === 'APPROVED') {
      const cents = votes.reduce((sum, vote) => sum + vote.amount_cents, 0);
      await tx.pollOption.update({
        where: { id: option.id },
        data: { status: 'ACTIVE', votes_cents: { increment: cents } },
      });
      await tx.poll.update({
        where: { id: entry.poll_id },
        data: { total_votes_cents: { increment: cents } },
      });
    } else {
      for (const vote of votes) {
        await returnRowFundingTx(tx, vote, 'poll', actor, 'Rejected custom poll entry');
        await tx.pollVote.update({
          where: { id: vote.id },
          data: { reversed_at: new Date(), reversed_by: actor },
        });
      }
      await tx.pollOption.update({ where: { id: option.id }, data: { status: 'REJECTED' } });
    }
    return tx.pollCustomEntry.update({ where: { id: entry.id }, data: { status } });
  });
}

export async function refundTargetContributions(
  tx: Tx,
  targetId: string,
  actor: string,
  publisher: DonationPublisher,
) {
  const target = await tx.fundTarget.findUnique({ where: { id: targetId } });
  if (!target) throw httpError(404, 'Target not found');
  const contributions = await tx.fundContribution.findMany({
    where: { target_id: targetId, ...liveRowWhere() },
    orderBy: { created_at: 'asc' },
  });
  return publisher.republishSpend('target', contributions, async () => {
    let refundedCents = 0;
    for (const contribution of contributions) {
      await returnRowFundingTx(
        tx,
        contribution,
        'target',
        actor,
        'Refunded removed fundraising target',
      );
      await tx.fundContribution.update({
        where: { id: contribution.id },
        data: { reversed_at: new Date(), reversed_by: actor },
      });
      refundedCents += contribution.amount_cents;
    }
    await tx.fundTarget.update({
      where: { id: target.id },
      data: {
        current_cents: { decrement: refundedCents },
        is_complete: target.current_cents - refundedCents >= target.target_cents,
      },
    });
    return { refunded_count: contributions.length, refunded_cents: refundedCents };
  });
}

export async function refundPollOptionVotes(
  tx: Tx,
  optionId: string,
  actor: string,
  publisher: DonationPublisher,
) {
  const option = await tx.pollOption.findUnique({ where: { id: optionId } });
  if (!option) throw httpError(404, 'Poll option not found');
  const votes = await tx.pollVote.findMany({
    where: { poll_option_id: optionId, ...liveRowWhere() },
    orderBy: { created_at: 'asc' },
  });
  return publisher.republishSpend('poll', votes, async () => {
    let refundedCents = 0;
    for (const vote of votes) {
      await returnRowFundingTx(tx, vote, 'poll', actor, 'Refunded removed poll option');
      await tx.pollVote.update({
        where: { id: vote.id },
        data: { reversed_at: new Date(), reversed_by: actor },
      });
      refundedCents += vote.amount_cents;
    }
    if (option.status === 'ACTIVE' && refundedCents > 0) {
      await decrementPollTalliesTx(tx, option.id, option.poll_id, refundedCents);
    }
    return { refunded_count: votes.length, refunded_cents: refundedCents };
  });
}

export async function previewIncentiveReversalTx(tx: Tx, kind: 'target' | 'option', id: string) {
  const target =
    kind === 'target'
      ? await tx.fundTarget.findUnique({ where: { id }, select: { id: true } })
      : await tx.pollOption.findUnique({ where: { id }, select: { id: true } });
  if (!target) throw httpError(404, 'Incentive not found');
  const rows =
    kind === 'target'
      ? await tx.fundContribution.findMany({ where: { target_id: id, ...liveRowWhere() } })
      : await tx.pollVote.findMany({ where: { poll_option_id: id, ...liveRowWhere() } });
  const destinations: ReversalDestination[] = [];
  for (const row of rows) {
    await assertNoRequestedPaymentRefundTx(tx, row.donation_id);
    destinations.push(
      ...(await rowReturnPreviewTx(tx, row, kind === 'target' ? 'target' : 'poll')),
    );
  }
  return { destinations };
}
