import type { Prisma } from '@prisma/client';
import type { PledgePlan } from '@dono/shared';
import { fitPaymentDescription } from './stripe.js';

/**
 * Render a pledge's shipping list as the text Stripe shows for the payment: every
 * physical reward with its quantity and chosen option values, in the donor's review
 * order — `2× Race Tee (colour=Black, size=Large)`.
 *
 * Only physical rewards appear. Digital, shoutout and custom rewards, poll votes,
 * own entries and targets never ship, and the claim, vote and contribution records
 * already carry them. A pledge with nothing to ship gets no description at all, so
 * its payment looks exactly as it did before this rule existed.
 *
 * It carries no money (Wallet funding and proportional top-ups mean the items do not
 * add up to the charged total), and no comment, email, address or claim answer.
 */
export async function pledgePaymentDescription(
  tx: Prisma.TransactionClient,
  plan: PledgePlan | null,
): Promise<string | null> {
  if (!plan) return null;
  const shippable = plan.selections
    .filter((selection) => selection.kind === 'REWARD' && selection.reward_type === 'PHYSICAL')
    .sort((a, b) => a.insertion_order - b.insertion_order);
  if (shippable.length === 0) return null;

  const rewardIds = [...new Set(shippable.map((selection) => selection.target_id))];
  const rewards = new Map(
    (
      await tx.reward.findMany({
        where: { id: { in: rewardIds } },
        select: { id: true, title: true, variants: { select: { id: true, options: true } } },
      })
    ).map((row) => [row.id, row]),
  );

  const parts = shippable.map((selection) => {
    const reward = rewards.get(selection.target_id);
    const variant = selection.variant_id
      ? reward?.variants.find((row) => row.id === selection.variant_id)
      : undefined;
    const options = variant ? optionText(variant.options) : null;
    // Shorthand: one line per reward line, `quantity× title (option=value, …)`.
    // Option names and values are never abbreviated — a packer must not decode them.
    return `${selection.quantity}× ${reward?.title ?? 'reward'}${options ? ` (${options})` : ''}`;
  });
  return fitPaymentDescription(parts.join('; '));
}

/** Variant options are stored as `{"size":"Large","colour":"Black"}` (#67).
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
