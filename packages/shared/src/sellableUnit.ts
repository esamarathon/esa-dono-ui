/**
 * Sellable-unit vocabulary for reward variants (#67).
 *
 * A Reward sells as units: one variant-less base unit, or one unit per variant
 * row. Identity, stock and enumeration math for those units lives here, so the
 * client and the server never re-derive it in divergent shapes.
 */

/** The stock counters shared by a Reward pool and its variant sub-caps. */
export interface StockedRow {
  /** Pool size or sub-cap; null = unlimited. */
  quantity_total: number | null;
  quantity_claimed: number;
}

/**
 * One sellable unit: the reward paired with one variant row, or with `null`
 * for a variant-less reward's single base unit.
 */
export interface SellableUnit<R = unknown, V extends { id: string } = { id: string }> {
  reward: R;
  variant: V | null;
}

/** The variant row type of a reward-shaped type, or never when it has none. */
type VariantRowOf<R> = R extends { variants?: readonly (infer V)[] | null | undefined }
  ? V extends { id: string }
    ? V
    : never
  : never;

/**
 * The sellable units of a reward: one unit per variant row when the reward has
 * any (active or not), otherwise one base unit. Callers that sell filter on
 * `variant.is_active`; an all-inactive reward must not fall back to its base
 * unit, because a reward with variant rows can never claim without one.
 */
export function sellableUnits<
  R extends { id: string; variants?: readonly { id: string }[] | null },
>(reward: R): SellableUnit<R, VariantRowOf<R>>[] {
  const variants = (reward.variants ?? []) as VariantRowOf<R>[];
  if (!variants.length) return [{ reward, variant: null }];
  return variants.map((variant) => ({ reward, variant }));
}

/**
 * Stable identity of one sellable unit: "rewardId:variantId"; the trailing
 * empty segment names the variant-less base unit. This is the only unit-key
 * format.
 */
export function unitKey(rewardId: string, variantId?: string | null): string {
  return `${rewardId}:${variantId ?? ''}`;
}

/**
 * True when two variant references name the same sellable unit of one reward:
 * absent and null are the same variant-less unit.
 */
export function sameVariant(a?: string | null, b?: string | null): boolean {
  return (a ?? null) === (b ?? null);
}

/**
 * The remaining units of one sellable unit under a per-account cap: the cap
 * minus the counted claims (every row, reversed ones included — #67).
 * null = uncapped.
 */
export function remainingQuota(cap: number | null, claimed: number): number | null {
  return cap == null ? null : Math.max(0, cap - claimed);
}

/**
 * Effective stock of one sellable unit: the shared pool and the variant sub-cap
 * both apply (#67/Q1). Infinity = unlimited. `own` is the unit's variant row;
 * pass the staged quantities in `quantity_claimed` to clip an in-flight
 * request against rows it has not written yet.
 */
export function effectiveStock(shared: StockedRow, own?: StockedRow | null): number {
  const pool =
    shared.quantity_total === null
      ? Infinity
      : Math.max(0, shared.quantity_total - shared.quantity_claimed);
  const subCap =
    own && own.quantity_total !== null
      ? Math.max(0, own.quantity_total - own.quantity_claimed)
      : Infinity;
  return Math.min(pool, subCap);
}

/** Display text for parsed variant options: "Large / Black" (values, name order). */
export function optionsText(options: Record<string, string>): string {
  return Object.keys(options)
    .sort()
    .map((name) => options[name])
    .join(' / ');
}

/** Display text for a variant's options JSON: "Large / Black" (values, name order). */
export function variantOptionsText(options: string): string {
  try {
    return optionsText(JSON.parse(options) as Record<string, string>);
  } catch {
    return options;
  }
}

/**
 * The display label for one reward pledge line: "T-shirt · Large / Black".
 * Single-sourced here so the client draft and the server plan capture the same
 * text (PlannedSelection.label).
 */
export function rewardLineLabel(
  reward: { title: string },
  variant?: { options: string } | null,
): string {
  return variant ? `${reward.title} · ${variantOptionsText(variant.options)}` : reward.title;
}
