import type { Reward, RewardVariant } from '../types';

/** One editable variant row of a reward's replace-set (#67/D6). */
export interface VariantRow {
  id?: string;
  options: Record<string, string>;
  /** Blank = draws the shared pool; a number is the row's stock sub-cap. */
  quantity_total: number | string | null;
  is_active: boolean;
}

/** One option set as edited: values are comma-separated in the input. */
export interface OptionSetDraft {
  name: string;
  values: string;
}

export function parseValues(values: string): string[] {
  return values
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

export function optionsKey(options: Record<string, string>): string {
  return Object.keys(options)
    .sort()
    .map((name) => `${name}=${options[name]}`)
    .join('|');
}

/** Display text for a variant's options JSON: "Large / Black" (values, name order). */
export function variantOptionsText(options: string): string {
  try {
    const parsed = JSON.parse(options) as Record<string, string>;
    return Object.keys(parsed)
      .sort()
      .map((name) => parsed[name])
      .join(' / ');
  } catch {
    return options;
  }
}

/** The cart/label text for a reward line: "T-shirt · Large / Black". */
export function rewardLineLabel(reward: Pick<Reward, 'title'>, variant?: RewardVariant | null) {
  return variant ? `${reward.title} · ${variantOptionsText(variant.options)}` : reward.title;
}

/** Effective stock of one sellable unit: the shared pool and the variant sub-cap
 *  both apply (#67/Q1). Infinity = unlimited. */
export function effectiveStock(
  reward: Pick<Reward, 'quantity_total' | 'quantity_claimed'>,
  variant?: RewardVariant | null,
): number {
  const shared =
    reward.quantity_total === null
      ? Infinity
      : Math.max(0, reward.quantity_total - reward.quantity_claimed);
  const own =
    variant && variant.quantity_total !== null
      ? Math.max(0, variant.quantity_total - variant.quantity_claimed)
      : Infinity;
  return Math.min(shared, own);
}

/** The quantity-stepper ceiling for one unit: stock, per-donation cap and the
 *  donor's remaining per-account allowance (#67). Infinity = unlimited. */
export function stepperMax(
  reward: Pick<
    Reward,
    'quantity_total' | 'quantity_claimed' | 'max_per_donation' | 'remaining_per_account'
  >,
  variant?: RewardVariant | null,
): number {
  const account =
    (variant ? variant.remaining_per_account : reward.remaining_per_account) ?? Infinity;
  return Math.min(effectiveStock(reward, variant), reward.max_per_donation ?? Infinity, account);
}

/** Parsed option sets of a reward: [{ name, values }]. */
export function parseOptionSets(optionSets: string | null | undefined): {
  name: string;
  values: string[];
}[] {
  if (!optionSets) return [];
  try {
    const parsed = JSON.parse(optionSets) as { name: string; values: string[] }[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
