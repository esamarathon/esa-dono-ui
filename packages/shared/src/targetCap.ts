import type { AutoOptOut, PledgePlan } from './pledgePlan.js';

/**
 * One target-Pool ask: the donor-chosen cents and the automatic top-up that came
 * with the selection. `order` is the donor's insertion order.
 */
export interface TargetAsk {
  target_id: string;
  donor_cents: number;
  auto_cents: number;
  order: number;
}

export interface TargetPlacement {
  target_id: string;
  donor_cents: number;
  auto_cents: number;
}

export interface TargetContinuationPlan {
  placements: TargetPlacement[];
  /**
   * Cents no selected target could take. They continue at the Default target
   * list — or, for an opted-out donation (#516), stay Unused pool money.
   */
  unplaced_cents: number;
}

/** Largest-remainder split of `total` by weight; ties follow insertion order. */
function proportionalShares(
  total: number,
  rows: ReadonlyArray<{ weight: number; order: number; index: number }>,
): number[] {
  const weights = rows.map((row) => (row.weight > 0 ? row.weight : 0));
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  const effective = weightSum > 0 ? weights : weights.map(() => 1);
  const totalWeight = effective.reduce((sum, weight) => sum + weight, 0);
  const shares = rows.map((_, index) => {
    const numerator = BigInt(total) * BigInt(effective[index]!);
    return {
      index,
      cents: Number(numerator / BigInt(totalWeight)),
      remainder: numerator % BigInt(totalWeight),
    };
  });
  let pennies = total - shares.reduce((sum, row) => sum + row.cents, 0);
  const byRemainder = [...shares].sort((a, b) => {
    if (a.remainder !== b.remainder) return a.remainder > b.remainder ? -1 : 1;
    const orderA = rows[a.index]!.order;
    const orderB = rows[b.index]!.order;
    return orderA - orderB || rows[a.index]!.index - rows[b.index]!.index;
  });
  for (const row of byRemainder) {
    if (pennies <= 0) break;
    shares[row.index]!.cents++;
    pennies--;
  }
  return shares.map((row) => row.cents);
}

/**
 * Pure target continuation (#201). Cap every ask at its target's live remaining
 * need, then send the excess to the donor's other selections in proportion,
 * repeating until no selected target has room. Money still left over leaves the
 * selection set for the Default target list; the caller decides that. Integer
 * cents throughout, largest remainder, insertion-order ties.
 *
 * With `auto_opt_out` (#516) the donor removed the automatic target money:
 * only the typed amounts count. A capped target's excess stops here — it is
 * never moved onward — and leaves in `unplaced_cents`.
 */
export function planTargetContinuation(
  asks: readonly TargetAsk[],
  capacity: Readonly<Record<string, number>>,
  options?: { auto_opt_out?: boolean | undefined },
): TargetContinuationPlan {
  const rows: Array<{ target_id: string; donor: number; auto: number; order: number }> = [];
  for (const ask of asks) {
    if (!Number.isSafeInteger(ask.donor_cents) || ask.donor_cents < 0)
      throw new Error('donor_cents must be non-negative integer cents');
    if (!Number.isSafeInteger(ask.auto_cents) || ask.auto_cents < 0)
      throw new Error('auto_cents must be non-negative integer cents');
    const existing = rows.find((row) => row.target_id === ask.target_id);
    if (existing) {
      existing.donor += ask.donor_cents;
      existing.auto += ask.auto_cents;
      existing.order = Math.min(existing.order, ask.order);
    } else {
      rows.push({
        target_id: ask.target_id,
        donor: ask.donor_cents,
        auto: ask.auto_cents,
        order: ask.order,
      });
    }
  }
  const placed = rows.map(() => 0);
  let excess = 0;
  rows.forEach((row, index) => {
    const intended = row.donor + row.auto;
    const room = Math.max(0, capacity[row.target_id] ?? 0);
    const take = Math.min(intended, room);
    placed[index] = take;
    excess += intended - take;
  });
  while (excess > 0 && options?.auto_opt_out !== true) {
    const open = rows
      .map((row, index) => ({
        index,
        weight: row.donor,
        order: row.order,
        room: Math.max(0, (capacity[row.target_id] ?? 0) - placed[index]!),
      }))
      .filter((row) => row.room > 0);
    if (!open.length) break;
    const shares = proportionalShares(excess, open);
    let moved = 0;
    open.forEach((row, position) => {
      const take = Math.min(shares[position]!, row.room);
      placed[row.index] = placed[row.index]! + take;
      moved += take;
    });
    // Every recipient can fill completely; a round that moves nothing would loop.
    if (moved === 0) break;
    excess -= moved;
  }
  return {
    placements: rows.map((row, index) => {
      const total = placed[index]!;
      const donor = Math.min(row.donor, total);
      return { target_id: row.target_id, donor_cents: donor, auto_cents: total - donor };
    }),
    unplaced_cents: excess,
  };
}

export interface TargetCapRow extends TargetPlacement {
  /** Cents the donor's selections intended for this target, before the cap. */
  intended_cents: number;
  /** Insertion order of the earliest selection for this target. */
  order: number;
  /** The target cannot take all of the intended cents. */
  capped: boolean;
}

export interface TargetCapView {
  rows: TargetCapRow[];
  /** Cents that continue to the Default target list, else Unused pool money. */
  continuation_cents: number;
}

/** The plan view the cap model needs; older plans lack `auto_opt_out` (#516). */
export type TargetPlanView = Pick<PledgePlan, 'selections' | 'top_up_rows'> & {
  auto_opt_out?: Partial<AutoOptOut> | undefined;
};

/** Build the review's asks from the immutable plan (donor cents plus top-ups). */
export function planAsks(plan: Pick<PledgePlan, 'selections' | 'top_up_rows'>): TargetAsk[] {
  return plan.selections.flatMap((selection, index) => {
    if (selection.kind !== 'TARGET') return [];
    const auto = plan.top_up_rows.find((row) => row.selection_index === index)?.amount_cents ?? 0;
    return [
      {
        target_id: selection.target_id,
        donor_cents: selection.amount_cents,
        auto_cents: auto,
        order: selection.insertion_order,
      },
    ];
  });
}

/**
 * Review-only cap model (#201). No stock, eligibility or write decisions: the
 * live remaining need per target comes from the caller, and the Default target list
 * is summarized by `continuation_cents`. An opted-out plan (#516) never moves a
 * capped target's excess onward, so the preview matches fulfillment.
 */
export function previewTargetCap(
  plan: TargetPlanView,
  remaining_cents: Readonly<Record<string, number>>,
): TargetCapView {
  const asks = planAsks(plan);
  const planOutcome = planTargetContinuation(asks, remaining_cents, {
    auto_opt_out: plan.auto_opt_out?.target === true,
  });
  const intended = new Map<string, { cents: number; order: number }>();
  for (const ask of asks) {
    const row = intended.get(ask.target_id);
    const cents = ask.donor_cents + ask.auto_cents;
    if (row) row.cents += cents;
    else intended.set(ask.target_id, { cents, order: ask.order });
  }
  const rows = planOutcome.placements.map((placement) => {
    const wanted = intended.get(placement.target_id)!.cents;
    return {
      ...placement,
      intended_cents: wanted,
      order: intended.get(placement.target_id)!.order,
      capped: placement.donor_cents + placement.auto_cents < wanted,
    };
  });
  return { rows, continuation_cents: planOutcome.unplaced_cents };
}
