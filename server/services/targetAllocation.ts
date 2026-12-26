import type { Prisma } from '@prisma/client';
import { planTargetContinuation, type TargetAsk, type TargetPlacement } from '@dono/shared';
import { contributeTargetSplitTx, targetRemainingCents } from './spend.js';
import { defaultTarget } from './defaultTarget.js';

export type { TargetAsk, TargetPlacement };

export interface TargetFulfillment {
  placements: TargetPlacement[];
  placedCents: number;
  /** Target-Pool money no eligible target accepted; it stays Unused pool money. */
  unplacedCents: number;
}

/**
 * Write target-Pool money: the donor's selections first (capped at each live
 * remaining need and continued in proportion), then the Default target chain for
 * whatever they could not take. Every chain write is `auto`; a selected target
 * keeps its donor mark on the cents the donor chose (#201, #236 D1). With
 * `auto_opt_out` (#516) the continuation and the chain both stop: what no
 * selected target takes stays Unused pool money.
 */
export async function fulfillTargetMoneyTx(
  tx: Prisma.TransactionClient,
  input: {
    donorId: string;
    donationId: string;
    channelId: string;
    asks: readonly TargetAsk[];
    /** Money with no target selection; it starts at the Default target list. */
    fallbackCents?: number;
    /**
     * The donor removed the automatic target money (#516): only typed amounts
     * count. A capped target's excess and any fallback money stop here and stay
     * Unused pool money — never the Default target list.
     */
    auto_opt_out?: boolean | undefined;
  },
): Promise<TargetFulfillment> {
  const targets = input.asks.length
    ? await tx.fundTarget.findMany({
        where: { id: { in: input.asks.map((ask) => ask.target_id) } },
      })
    : [];
  const capacity: Record<string, number> = {};
  for (const target of targets)
    capacity[target.id] =
      target.is_active && !target.is_complete ? targetRemainingCents(target) : 0;
  const optOut = input.auto_opt_out === true;
  const plan = planTargetContinuation(input.asks, capacity, { auto_opt_out: optOut });
  const placements: TargetPlacement[] = [];
  for (const placement of plan.placements) {
    if (placement.donor_cents + placement.auto_cents <= 0) continue;
    await contributeTargetSplitTx(
      tx,
      input.donorId,
      placement.target_id,
      { donor: placement.donor_cents, auto: placement.auto_cents },
      { mode: 'pool', donation_id: input.donationId, source: 'donor' },
    );
    placements.push(placement);
  }
  let remaining = (optOut ? 0 : (input.fallbackCents ?? 0)) + plan.unplaced_cents;
  // The resolver reads live state, so each write advances the chain past the
  // target it just filled. Money that no eligible target takes stays Unused.
  const filled = new Set(
    plan.placements
      .filter((placement) => placement.donor_cents + placement.auto_cents > 0)
      .map((placement) => placement.target_id),
  );
  while (remaining > 0 && !optOut) {
    const targetId = await defaultTarget(tx, input.channelId, { exclude: filled });
    if (!targetId) break;
    const target = await tx.fundTarget.findUniqueOrThrow({ where: { id: targetId } });
    const take = Math.min(remaining, targetRemainingCents(target));
    if (take <= 0) {
      filled.add(targetId);
      continue;
    }
    await contributeTargetSplitTx(
      tx,
      input.donorId,
      targetId,
      { donor: 0, auto: take },
      { mode: 'pool', donation_id: input.donationId, source: 'auto' },
    );
    placements.push({ target_id: targetId, donor_cents: 0, auto_cents: take });
    remaining -= take;
    filled.add(targetId);
  }
  return {
    placements,
    placedCents: placements.reduce((sum, row) => sum + row.donor_cents + row.auto_cents, 0),
    unplacedCents: remaining,
  };
}
