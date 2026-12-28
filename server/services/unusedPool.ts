import type { UnusedCategory } from '@dono/shared';
import type { Prisma } from '@prisma/client';
import { isTargetOpen, isPollOpen, parsePledgePlan, type AutoOptOut } from '@dono/shared';
import { httpError } from '../lib/httpError.js';
import {
  assertPaymentRefundFreeze,
  liveRowWhere,
  readDonationAccountingTx,
} from './poolAccounting.js';
import { targetRemainingCents } from './spend.js';
import { reverseSpendTx } from './spendReversal.js';
import type { DonationPublisher } from './webhooks/donationPublisher.js';

type Tx = Prisma.TransactionClient;
export type { UnusedCategory };
export function unusedCategory(value: unknown): UnusedCategory {
  if (value !== 'poll' && value !== 'target')
    throw httpError(400, 'Category must be poll or target');
  return value;
}
async function sourceTx(tx: Tx, id: string) {
  const donation = await readDonationAccountingTx(tx, id);
  if (donation.pledge_amount_cents === null || donation.status !== 'COMPLETED')
    throw httpError(409, 'Only COMPLETED pooled donations have Unused pool money');
  if (!donation.channel_id) throw httpError(409, 'An admin must route this donation first');
  assertPaymentRefundFreeze(donation.payment_refund_requested);
  return donation;
}

/** Safe read model: no donor join, private claim data or staff email. */
export async function listUnusedTx(
  tx: Tx,
  filters: { comments_only?: boolean; show_ended?: boolean; channel_id?: string },
) {
  const donations = await tx.donation.findMany({
    where: {
      status: 'COMPLETED',
      pledge_amount_cents: { not: null },
      ...(filters.comments_only !== false ? { comment: { not: null } } : {}),
      ...(!filters.show_ended ? { OR: [{ event: { ended_at: null } }, { event_id: null }] } : {}),
      ...(filters.channel_id ? { channel_id: filters.channel_id } : {}),
    },
    orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
    select: {
      id: true,
      donor_name: true,
      comment: true,
      created_at: true,
      channel_id: true,
      event: { select: { id: true, name: true, ended_at: true } },
      // The opt-out the donor confirmed at review (#516), readable from the
      // stored plan; older pledges without one read as today's behaviour.
      pledge: { select: { format: true, confirmed_plan: true } },
    },
  });
  const result = [];
  for (const donation of donations) {
    // The relation join is internal; the safe projection below never leaks the
    // stored plan (it can carry private claim data).
    const { pledge, ...safe } = donation;
    if (filters.comments_only !== false && !donation.comment?.trim()) continue;
    const state = await readDonationAccountingTx(tx, donation.id);
    const poll = await tx.pollVote.findMany({
      where: { donation_id: donation.id, source: 'moderator', ...liveRowWhere() },
      select: {
        id: true,
        amount_cents: true,
        allocated_at: true,
        poll_option: {
          select: {
            label: true,
            status: true,
            poll: { select: { is_active: true, ends_at: true } },
          },
        },
      },
    });
    const target = await tx.fundContribution.findMany({
      where: { donation_id: donation.id, source: 'moderator', ...liveRowWhere() },
      select: {
        id: true,
        amount_cents: true,
        allocated_at: true,
        target: { select: { title: true, is_active: true, is_complete: true } },
      },
    });
    const assignments = [
      ...poll.map((row) => ({
        id: row.id,
        category: 'poll' as const,
        label: row.poll_option.label,
        amount_cents: row.amount_cents,
        allocated_at: row.allocated_at,
        can_undo: row.poll_option.status === 'ACTIVE' && isPollOpen(row.poll_option.poll),
      })),
      ...target.map((row) => ({
        id: row.id,
        category: 'target' as const,
        label: row.target.title,
        amount_cents: row.amount_cents,
        allocated_at: row.allocated_at,
        can_undo: isTargetOpen(row.target),
      })),
    ];
    const unused_cents = {
      poll: state.pools.poll.unused_cents,
      target: state.pools.target.unused_cents,
    };
    // Information only (#516): the donor removed this category's automatic
    // money at review. Never a block or an extra confirm step.
    const optOut: AutoOptOut =
      pledge?.format === 'POOLED' && pledge.confirmed_plan
        ? parsePledgePlan(pledge.confirmed_plan).auto_opt_out
        : { poll: false, target: false };
    const donor_removed = { poll: optOut.poll, target: optOut.target };
    if (unused_cents.poll || unused_cents.target || assignments.length)
      result.push({ ...safe, unused_cents, donor_removed, assignments });
  }
  return result;
}

/** Picker and mutation share eligibility and server-computed impact. */
export async function unusedTargetsTx(tx: Tx, donationId: string, category: UnusedCategory) {
  const donation = await sourceTx(tx, donationId);
  const amount = donation.pools[category].unused_cents;
  const channel = await tx.channel.findUniqueOrThrow({
    where: { id: donation.channel_id! },
    select: { event_id: true },
  });
  // ADR-0012: the donation's Channel, or a shared incentive of the same Event.
  const scope = {
    event_id: channel.event_id,
    OR: [{ channel_id: donation.channel_id }, { channel_id: null }],
  };
  const targets =
    category === 'poll'
      ? (
          await tx.pollOption.findMany({
            where: {
              status: 'ACTIVE',
              poll: {
                is_active: true,
                AND: [scope, { OR: [{ ends_at: null }, { ends_at: { gt: new Date() } }] }],
              },
            },
            orderBy: { id: 'asc' },
            select: {
              id: true,
              label: true,
              votes_cents: true,
              poll: { select: { title: true, channel_id: true } },
            },
          })
        ).map((row) => ({
          id: row.id,
          label: `${row.poll.title}: ${row.label}`,
          channel_id: row.poll.channel_id,
          before_cents: row.votes_cents,
          after_cents: row.votes_cents + amount,
          target_cents: null as number | null,
        }))
      : (
          await tx.fundTarget.findMany({
            where: { ...scope, is_active: true, is_complete: false },
            orderBy: { id: 'asc' },
            select: {
              id: true,
              title: true,
              channel_id: true,
              current_cents: true,
              target_cents: true,
            },
          })
        )
          .map((row) => ({
            id: row.id,
            label: row.title,
            channel_id: row.channel_id,
            before_cents: row.current_cents,
            // #201: a target can take at most what its target still needs.
            after_cents: Math.min(row.current_cents + amount, row.target_cents),
            target_cents: row.target_cents,
          }))
          .filter((row) => row.before_cents < row.target_cents);
  return { amount_cents: amount, targets };
}

/** Own transaction lock, reads, row, tallies and outbox form one atomic operation.
 * This is NOT initial fulfillment or a donor credit spend: ended poll/target credit
 * is effectively unreserved here, while raw grants remain untouched for Undo end.
 */
export async function assignUnusedTx(
  tx: Tx,
  donationId: string,
  category: UnusedCategory,
  targetId: string,
  expected: number,
  actor: string,
  publisher: DonationPublisher,
) {
  if (!actor) throw httpError(400, 'Assignment actor required');
  if (!Number.isSafeInteger(expected) || expected <= 0)
    throw httpError(400, 'Expected amount must be positive integer cents');
  const donation = await sourceTx(tx, donationId);
  const picker = await unusedTargetsTx(tx, donationId, category);
  if (picker.amount_cents !== expected)
    throw httpError(409, 'Unused amount changed; reload before assigning');
  if (!picker.targets.some((target) => target.id === targetId))
    throw httpError(409, 'Target is no longer eligible');
  return publisher.republish(donationId, async () => {
    const data = {
      donation_id: donationId,
      donor_id: donation.donor_id,
      amount_cents: expected,
      source: 'moderator',
      allocated_by: actor,
      allocated_at: new Date(),
    };
    let row;
    if (category === 'poll') {
      const option = await tx.pollOption.findUniqueOrThrow({ where: { id: targetId } });
      row = await tx.pollVote.create({
        data: { ...data, poll_id: option.poll_id, poll_option_id: option.id },
      });
      await tx.pollOption.update({
        where: { id: option.id },
        data: { votes_cents: { increment: expected } },
      });
      await tx.poll.update({
        where: { id: option.poll_id },
        data: { total_votes_cents: { increment: expected } },
      });
    } else {
      const target = await tx.fundTarget.findUniqueOrThrow({ where: { id: targetId } });
      // #201: cap at the target's remaining need; the remainder stays Unused pool
      // money on the donation (it is computed, so it reappears automatically).
      const placed = Math.min(expected, targetRemainingCents(target));
      if (placed <= 0) throw httpError(409, 'Target is no longer eligible');
      row = await tx.fundContribution.create({
        data: { ...data, target_id: target.id, amount_cents: placed },
      });
      await tx.fundTarget.update({
        where: { id: target.id },
        data: {
          current_cents: { increment: placed },
          is_complete: target.current_cents + placed >= target.target_cents,
        },
      });
    }
    return row;
  });
}

export async function undoUnusedTx(
  tx: Tx,
  category: UnusedCategory,
  rowId: string,
  actor: string,
  publisher: DonationPublisher,
) {
  const row =
    category === 'poll'
      ? await tx.pollVote.findUnique({
          where: { id: rowId },
          include: { poll_option: { include: { poll: true } } },
        })
      : await tx.fundContribution.findUnique({ where: { id: rowId }, include: { target: true } });
  if (!row || row.source !== 'moderator' || !row.donation_id)
    throw httpError(404, 'Moderator assignment not found');
  if ('poll_option' in row) {
    const { poll } = row.poll_option;
    if (row.poll_option.status !== 'ACTIVE' || !isPollOpen(poll))
      throw httpError(409, 'Assignment target is closed');
  } else if (!isTargetOpen(row.target)) throw httpError(409, 'Assignment target is closed');
  await reverseSpendTx(
    tx,
    row.donor_id,
    category === 'poll' ? 'vote' : 'contribution',
    row.id,
    actor,
    publisher,
  );
  return { success: true };
}
