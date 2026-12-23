import type { Prisma } from '@prisma/client';
import type { PledgePlan } from '@dono/shared';
import { fitPaymentDescription } from './stripe.js';

/** One shippable row: a physical reward line of a pledge. */
export interface ShippingItem {
  rewardId: string;
  variantId: string | null;
  quantity: number;
  /** `Race Tee (colour=Black, size=Large)` — names kept, never abbreviated. */
  label: string;
}

/**
 * The shipping rows of a pledge: every physical reward with its quantity and
 * chosen option values, in the donor's review order. Only physical rewards
 * appear. Digital, shoutout and custom rewards, poll votes, own entries and
 * targets never ship, and the claim, vote and contribution records already
 * carry them. A pledge with nothing to ship gets no rows at all, so its payment
 * looks exactly as it did before this rule existed.
 *
 * Each row becomes its own zero-amount Stripe line item and, with the others,
 * the payment's shipping list. The rows carry no money (Wallet funding and
 * proportional top-ups mean item prices do not add up to the charged total), and
 * no comment, email, address or claim answer.
 */
export async function pledgeShippingItems(
  tx: Prisma.TransactionClient,
  plan: PledgePlan | null,
): Promise<ShippingItem[]> {
  if (!plan) return [];
  const shippable = plan.selections
    .filter((selection) => selection.kind === 'REWARD' && selection.reward_type === 'PHYSICAL')
    .sort((a, b) => a.insertion_order - b.insertion_order);
  if (shippable.length === 0) return [];

  const rewardIds = [...new Set(shippable.map((selection) => selection.target_id))];
  const rewards = new Map(
    (
      await tx.reward.findMany({
        where: { id: { in: rewardIds } },
        select: { id: true, title: true, variants: { select: { id: true, options: true } } },
      })
    ).map((row) => [row.id, row]),
  );

  // One row per sellable unit: two variants of one reward stay two rows, while a
  // repeated line of the same unit merges, so the receipt never prints the same
  // row twice. First occurrence fixes the position (unitKey ordering, #67).
  const rows = new Map<string, ShippingItem>();
  for (const selection of shippable) {
    const key = `${selection.target_id}:${selection.variant_id ?? ''}`;
    const existing = rows.get(key);
    if (existing) {
      existing.quantity += selection.quantity;
      continue;
    }
    const reward = rewards.get(selection.target_id);
    const variant = selection.variant_id
      ? reward?.variants.find((row) => row.id === selection.variant_id)
      : undefined;
    const options = variant ? optionText(variant.options) : null;
    rows.set(key, {
      rewardId: selection.target_id,
      variantId: selection.variant_id ?? null,
      quantity: selection.quantity,
      label: `${reward?.title ?? 'reward'}${options ? ` (${options})` : ''}`,
    });
  }
  return [...rows.values()];
}

/**
 * The same rows as one text for the PaymentIntent description
 * (`2× Race Tee (colour=Black, size=Large); 1× Pin Set`). The payment detail page
 * shows this more reliably than the line items, so a packer reads one line.
 */
export function shippingListDescription(items: readonly ShippingItem[]): string | null {
  if (items.length === 0) return null;
  return fitPaymentDescription(items.map((item) => `${item.quantity}× ${item.label}`).join('; '));
}

/**
 * Variant options are stored as `{"size":"Large","colour":"Black"}` (#67).
 *
 * Names are kept, unlike `variantOptionsText()` from `@dono/shared`, which renders
 * values only ("Black / Large") for staff screens and the plan label. A shipping
 * list must name each axis: with two option sets, values alone do not say which
 * is the size.
 */
function optionText(stored: string): string | null {
  try {
    const parsed: unknown = JSON.parse(stored);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const pairs = Object.entries(parsed as Record<string, unknown>)
      .filter(([, value]) => typeof value === 'string' || typeof value === 'number')
      .map(([name, value]) => `${name}=${String(value)}`);
    return pairs.length ? pairs.join(', ') : null;
  } catch {
    // A corrupt definition must never block a payment; the claim keeps the truth.
    return null;
  }
}
