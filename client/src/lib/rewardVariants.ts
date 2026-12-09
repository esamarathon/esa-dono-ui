import type { Reward, RewardVariant } from '../types';
import { effectiveStock, sameVariant } from '@dono/shared';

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

/** The usable option sets: trimmed name and at least one value. Blank rows drop out. */
export function usableOptionSets(
  optionSets: OptionSetDraft[],
): { name: string; values: string[] }[] {
  return optionSets
    .map((s) => ({ name: s.name.trim(), values: parseValues(s.values) }))
    .filter((s) => s.name && s.values.length);
}

export function optionsKey(options: Record<string, string>): string {
  return Object.keys(options)
    .sort()
    .map((name) => `${name}=${options[name]}`)
    .join('|');
}

/** Display text for parsed variant options: "Large / Black" (values, name order). */
export function optionsText(options: Record<string, string>): string {
  return Object.keys(options)
    .sort()
    .map((name) => options[name])
    .join(' / ');
}

/** Staff display text for parsed variant options, names included: "color: Black · size: Large".
 *  Donor-facing text stays `optionsText`. */
export function optionsTextWithNames(options: Record<string, string>): string {
  return Object.keys(options)
    .sort()
    .map((name) => `${name}: ${options[name]}`)
    .join(' · ');
}

/** Display text for a variant's options JSON: "Large / Black" (values, name order). */
export function variantOptionsText(options: string): string {
  try {
    return optionsText(JSON.parse(options) as Record<string, string>);
  } catch {
    return options;
  }
}

/** The label text for a draft pledge line: "T-shirt · Large / Black". */
export function rewardLineLabel(reward: Pick<Reward, 'title'>, variant?: RewardVariant | null) {
  return variant ? `${reward.title} · ${variantOptionsText(variant.options)}` : reward.title;
}

/** Units of a reward that its OTHER draft lines (sibling variants) already take
 *  from the shared stock pool (#67). */
export function siblingQuantity(
  lines: readonly {
    kind: string;
    target_id: string;
    variant_id?: string | null;
    quantity?: number;
  }[],
  rewardId: string,
  variantId?: string | null,
): number {
  return lines
    .filter(
      (i) =>
        i.kind === 'REWARD' && i.target_id === rewardId && !sameVariant(i.variant_id, variantId),
    )
    .reduce((sum, i) => sum + (i.quantity ?? 1), 0);
}

/** The quantity-stepper ceiling for one unit: stock, per-donation cap and the
 *  donor's remaining per-account allowance (#67). Infinity = unlimited.
 *  `takenBySiblings` is what the reward's other variant lines already draw from
 *  the shared pool; it reduces the stock bound only. The per-donation and
 *  per-account caps are per (reward, variant) and are never summed. */
export function stepperMax(
  reward: Pick<
    Reward,
    'quantity_total' | 'quantity_claimed' | 'max_per_donation' | 'remaining_per_account'
  >,
  variant?: RewardVariant | null,
  takenBySiblings = 0,
): number {
  const account =
    (variant ? variant.remaining_per_account : reward.remaining_per_account) ?? Infinity;
  const stock = effectiveStock(
    { ...reward, quantity_claimed: reward.quantity_claimed + takenBySiblings },
    variant,
  );
  return Math.min(stock, reward.max_per_donation ?? Infinity, account);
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
