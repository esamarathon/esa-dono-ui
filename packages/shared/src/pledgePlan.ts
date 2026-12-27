import { MIN_SPEND_CENTS } from './money.js';

export type PoolCategory = 'reward' | 'poll' | 'target';
export type PledgeItemKind = 'REWARD' | 'POLL_VOTE' | 'POLL_CUSTOM' | 'TARGET';

/**
 * One yes/no opt-out per category for automatic money (#516): the donor removed
 * the automatic part of the poll/target Pool at review. Rewards never receive
 * automatic money, so they have no flag.
 */
export interface AutoOptOut {
  poll: boolean;
  target: boolean;
}
export type AutoOptOutCategory = keyof AutoOptOut;

/**
 * The automatic poll pick (#585): where the donation's undirected poll money
 * goes when the flags allow it. Its own place in the plan — never an ordinary
 * selection (a selection would be topped up to the full pledge, past the tie
 * limit) and never part of `usage_cents`. Fixed at `createPledge` (option and
 * amount), recorded as one `source = auto` vote at fulfillment unless the poll
 * or the option closed first. `label` and `poll_title` are display metadata
 * like `PlannedSelection.label`: the exact plan comparison ignores them.
 */
export interface AutoPollPick {
  poll_id: string;
  option_id: string;
  amount_cents: number;
  /** Option display name captured at pick time. */
  label: string;
  /** Poll display name captured at pick time. */
  poll_title: string;
}

/** Stored plans predate later fields (#67 label, #516 auto_opt_out, #585 auto_poll_pick). */
export function parsePledgePlan(json: string): PledgePlan {
  const plan = JSON.parse(json) as Omit<PledgePlan, 'auto_opt_out' | 'auto_poll_pick'> & {
    auto_opt_out?: Partial<AutoOptOut>;
    auto_poll_pick?: AutoPollPick | null;
  };
  return {
    ...plan,
    auto_opt_out: {
      poll: plan.auto_opt_out?.poll ?? false,
      target: plan.auto_opt_out?.target ?? false,
    },
    auto_poll_pick: plan.auto_poll_pick ?? null,
  };
}

/** Prices and physical status come from the caller's validated reward catalog. */
export interface PledgeSelection {
  kind: PledgeItemKind;
  target_id: string;
  poll_id?: string | null;
  amount_cents: number;
  insertion_order: number;
  quantity?: number;
  unit_price_cents?: number | null;
  reward_type?: string | null;
  /** REWARD only — the RewardVariant selected (#67); null for variant-less rewards. */
  variant_id?: string | null;
  /** Opaque selection data is carried through unchanged; text validation is live. */
  data?: unknown;
}

export interface PlannedSelection extends PledgeSelection {
  poll_id: string | null;
  quantity: number;
  unit_price_cents: number | null;
  reward_type: string | null;
  variant_id: string | null;
  data: unknown;
  /**
   * Display name captured at plan time ("T-shirt · Large / Black"), attached by
   * the server to the stored plan only. Optional: planPledge output omits it and
   * the exact plan comparison ignores it (#67) — it is display metadata, not
   * money. Older stored plans lack it; renderers fall back to target_id.
   */
  label?: string | null;
}

export interface PledgePlan {
  pledge_amount_cents: number;
  selections: PlannedSelection[];
  /** Donor-directed usage, before proportional auto-allocation. */
  usage_cents: Record<PoolCategory, number>;
  overage_cents: Record<PoolCategory, number>;
  top_up_rows: Array<{ selection_index: number; amount_cents: number }>;
  /** Categories whose automatic money the donor removed at review (#516). */
  auto_opt_out: AutoOptOut;
  /** The automatic poll pick (#585), or null when the rules suppress it. */
  auto_poll_pick: AutoPollPick | null;
  /**
   * The donor's comment keeps the automatic target money off (#585), decided at
   * createPledge like the poll pick. Attached by the server to the stored plan
   * only, so payment and every receipt follow the same decision even when
   * `auto-target-pick-with-comment` changes later. Older stored plans lack it.
   */
  comment_stops_target?: boolean;
  wallet_applied_cents: number;
  new_money_cents: number;
  requires_shipping: boolean;
}

function integer(value: number, minimum: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`${label} must be an integer of at least ${minimum} cents`);
  }
}

/**
 * Pure review plan. No stock, eligibility, Channel, text or fallback decisions.
 * Each category gets D independently. Largest remainders use exact integer
 * arithmetic, with insertion-order ties (array order is only the final tie).
 * Overages are returned for the pool bar; they are never silently clipped.
 */
export function planPledge(input: {
  pledge_amount_cents: number;
  selections: readonly PledgeSelection[];
  available_wallet_cents: number | null;
  /** The donor removed the automatic money of these categories (#516). */
  auto_opt_out?: Partial<AutoOptOut> | undefined;
  /**
   * The automatic poll pick (#585), computed by the caller with
   * `planAutoPollPick` from live votes and flags. Stored verbatim and never
   * topped up; absent means no pick.
   */
  auto_poll_pick?: AutoPollPick | null | undefined;
}): PledgePlan {
  const d = input.pledge_amount_cents;
  const autoOptOut: AutoOptOut = {
    poll: input.auto_opt_out?.poll === true,
    target: input.auto_opt_out?.target === true,
  };
  integer(d, MIN_SPEND_CENTS, 'pledge_amount_cents');
  if (input.available_wallet_cents !== null) {
    integer(input.available_wallet_cents, 0, 'available_wallet_cents');
  }
  const usage: Record<PoolCategory, number> = { reward: 0, poll: 0, target: 0 };
  let physical = 0;
  const selections = input.selections.map((selection): PlannedSelection => {
    if (!['REWARD', 'POLL_VOTE', 'POLL_CUSTOM', 'TARGET'].includes(selection.kind)) {
      throw new Error('Invalid selection kind');
    }
    integer(selection.insertion_order, 0, 'insertion_order');
    const reward = selection.kind === 'REWARD';
    const quantity = reward ? (selection.quantity ?? 1) : 1;
    integer(quantity, 1, 'quantity');
    const price = reward ? selection.unit_price_cents : null;
    if (reward) {
      integer(price!, 1, 'unit_price_cents');
      if (!['DIGITAL', 'PHYSICAL', 'SHOUTOUT', 'CUSTOM'].includes(selection.reward_type ?? '')) {
        throw new Error('Validated reward_type required');
      }
    }
    const amount = reward ? price! * quantity : selection.amount_cents;
    integer(amount, MIN_SPEND_CENTS, 'Selection amount');
    const category = reward ? 'reward' : selection.kind === 'TARGET' ? 'target' : 'poll';
    usage[category] += amount;
    integer(usage[category], 0, 'Pool usage');
    if (reward && selection.reward_type === 'PHYSICAL') physical += amount;
    return {
      kind: selection.kind,
      target_id: selection.target_id,
      poll_id: selection.poll_id ?? null,
      amount_cents: amount,
      insertion_order: selection.insertion_order,
      quantity,
      unit_price_cents: price ?? null,
      reward_type: reward ? (selection.reward_type ?? null) : null,
      // Always present (never undefined): the client and server plans are
      // compared with isDeepStrictEqual, which is key-set sensitive (#67).
      variant_id: reward ? (selection.variant_id ?? null) : null,
      data: selection.data ?? null,
    };
  });
  const overage = {
    reward: Math.max(0, usage.reward - d),
    poll: Math.max(0, usage.poll - d),
    target: Math.max(0, usage.target - d),
  };
  const topUps: PledgePlan['top_up_rows'] = [];
  for (const category of ['poll', 'target'] as const) {
    // The donor removed this category's automatic money (#516): only the typed
    // amounts count, and the rest stays Unused pool money.
    if (autoOptOut[category]) continue;
    const used = usage[category];
    if (used === 0 || used >= d) continue;
    const weighted = selections.flatMap((selection, index) => {
      const matches =
        category === 'target'
          ? selection.kind === 'TARGET'
          : selection.kind === 'POLL_VOTE' || selection.kind === 'POLL_CUSTOM';
      if (!matches) return [];
      const numerator = BigInt(d - used) * BigInt(selection.amount_cents);
      return [
        {
          index,
          order: selection.insertion_order,
          cents: Number(numerator / BigInt(used)),
          remainder: numerator % BigInt(used),
        },
      ];
    });
    let pennies = d - used - weighted.reduce((sum, row) => sum + row.cents, 0);
    weighted.sort((a, b) =>
      a.remainder === b.remainder
        ? a.order - b.order || a.index - b.index
        : a.remainder > b.remainder
          ? -1
          : 1,
    );
    for (const row of weighted) {
      if (pennies > 0) {
        row.cents++;
        pennies--;
      }
      if (row.cents > 0) topUps.push({ selection_index: row.index, amount_cents: row.cents });
    }
  }
  topUps.sort((a, b) => a.selection_index - b.selection_index);
  let wallet = Math.min(input.available_wallet_cents ?? 0, Math.max(0, d - physical));
  if (d - wallet > 0 && d - wallet < 50) wallet = d - 50;
  return {
    pledge_amount_cents: d,
    selections,
    usage_cents: usage,
    overage_cents: overage,
    top_up_rows: topUps,
    auto_opt_out: autoOptOut,
    auto_poll_pick: input.auto_poll_pick ?? null,
    wallet_applied_cents: wallet,
    new_money_cents: d - wallet,
    requires_shipping: physical > 0,
  };
}
