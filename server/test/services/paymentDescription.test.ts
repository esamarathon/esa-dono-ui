import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { planPledge, type PledgeSelection } from '@dono/shared';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import { createReward } from '../../services/incentiveLifecycle.js';
import { pledgePaymentDescription } from '../../services/paymentDescription.js';
import { PAYMENT_DESCRIPTION_MAX } from '../../services/stripe.js';
import { DEFAULT_EVENT_ID, ensureDefaultEvent } from '../helpers/fixtures.js';

const prisma = createDatabaseClient();
const rewards: string[] = [];

beforeAll(async () => {
  await ensureDefaultEvent(prisma);
});

afterAll(async () => {
  await prisma.reward.deleteMany({ where: { id: { in: rewards } } });
  await prisma.$disconnect();
});

/** A reward with optional variant rows (#67); returns it with its first variant. */
async function reward(
  title: string,
  type: 'PHYSICAL' | 'DIGITAL',
  options?: Record<string, string>,
) {
  const row = await createReward({
    title,
    type,
    cost_cents: 1500,
    quantity_total: 100,
    event_id: DEFAULT_EVENT_ID,
    ...(options ? { variants: [{ options, sort_order: 0 }] } : {}),
  });
  rewards.push(row.id);
  return { row, variant: row.variants[0] ?? null };
}

function rewardSelection(
  id: string,
  type: 'PHYSICAL' | 'DIGITAL',
  insertion_order: number,
  variantId: string | null = null,
  quantity = 1,
): PledgeSelection {
  return {
    kind: 'REWARD',
    target_id: id,
    variant_id: variantId,
    quantity,
    unit_price_cents: 1500,
    reward_type: type,
    amount_cents: 1500 * quantity,
    insertion_order,
  };
}

function plan(selections: PledgeSelection[], pledgeCents = 6000) {
  return planPledge({
    pledge_amount_cents: pledgeCents,
    selections,
    available_wallet_cents: null,
  });
}

function description(selections: PledgeSelection[], pledgeCents?: number) {
  return prisma.$transaction((tx) => pledgePaymentDescription(tx, plan(selections, pledgeCents)));
}

describe('Stripe shipping list', () => {
  it('lists only the physical rewards, with quantity and option values', async () => {
    const shirt = await reward('Race Tee', 'PHYSICAL', { size: 'Large', colour: 'Black' });
    const badge = await reward('Profile Badge', 'DIGITAL');
    const text = await description([
      rewardSelection(shirt.row.id, 'PHYSICAL', 0, shirt.variant!.id, 2),
      rewardSelection(badge.row.id, 'DIGITAL', 1),
      // Votes and targets never ship, so they never reach the shipping list.
      {
        kind: 'POLL_VOTE',
        target_id: 'option',
        poll_id: 'poll',
        amount_cents: 500,
        insertion_order: 2,
      },
      { kind: 'TARGET', target_id: 'target', amount_cents: 500, insertion_order: 3 },
    ]);
    expect(text).toBe('2× Race Tee (colour=Black, size=Large)');
    // Non-shipping items and money stay out of the packer's list.
    expect(text).not.toContain('Profile Badge');
    expect(text).not.toContain('Vote');
    expect(text).not.toContain('Target');
    expect(text).not.toContain('$');
  });

  it('follows the donor review order, not the stored row order', async () => {
    const first = await reward('Second Shirt', 'PHYSICAL');
    const second = await reward('Third Shirt', 'PHYSICAL');
    const text = await description([
      rewardSelection(second.row.id, 'PHYSICAL', 1),
      rewardSelection(first.row.id, 'PHYSICAL', 0),
    ]);
    expect(text).toBe('1× Second Shirt; 1× Third Shirt');
  });

  it('fits the PaymentIntent limit instead of failing the create', async () => {
    const long = await reward('Very Long Shirt '.repeat(80), 'PHYSICAL');
    const text = (await description([rewardSelection(long.row.id, 'PHYSICAL', 0)]))!;
    expect(Array.from(text)).toHaveLength(PAYMENT_DESCRIPTION_MAX);
    expect(text.endsWith('…')).toBe(true);
  });

  it('still prints a shippable line whose definition or catalog row is gone', async () => {
    const shirt = await reward('Race Tee', 'PHYSICAL', { size: 'Large' });
    // A corrupt option definition degrades to the bare title: the create is the
    // last step before a donor can pay, so it must never throw here.
    await prisma.rewardVariant.update({
      where: { id: shirt.variant!.id },
      data: { options: 'not json' },
    });
    expect(
      await description([rewardSelection(shirt.row.id, 'PHYSICAL', 0, shirt.variant!.id)]),
    ).toBe('1× Race Tee');
    // A vanished reward row keeps the line with a neutral title rather than throwing.
    await prisma.reward.delete({ where: { id: shirt.row.id } });
    expect(
      await description([rewardSelection(shirt.row.id, 'PHYSICAL', 0, shirt.variant!.id)]),
    ).toBe('1× reward');
  });

  it('has no description when nothing ships', async () => {
    expect(await prisma.$transaction((tx) => pledgePaymentDescription(tx, null))).toBeNull();
    expect(await description([])).toBeNull();
    const badge = await reward('Profile Badge', 'DIGITAL');
    expect(
      await description([
        rewardSelection(badge.row.id, 'DIGITAL', 0),
        {
          kind: 'POLL_VOTE',
          target_id: 'option',
          poll_id: 'poll',
          amount_cents: 500,
          insertion_order: 1,
        },
        { kind: 'TARGET', target_id: 'target', amount_cents: 500, insertion_order: 2 },
      ]),
    ).toBeNull();
  });
});
