import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { planPledge, type PledgeSelection } from '@dono/shared';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import { createReward } from '../../services/incentiveLifecycle.js';
import { pledgeShippingItems, shippingListDescription } from '../../services/paymentDescription.js';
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

function rows(selections: PledgeSelection[], pledgeCents?: number) {
  return prisma.$transaction((tx) => pledgeShippingItems(tx, plan(selections, pledgeCents)));
}

describe('Stripe shipping rows', () => {
  it('keeps only the physical reward lines, with quantity, label and ids', async () => {
    const shirt = await reward('Race Tee', 'PHYSICAL', { size: 'Large', colour: 'Black' });
    const badge = await reward('Profile Badge', 'DIGITAL');
    const items = await rows([
      rewardSelection(shirt.row.id, 'PHYSICAL', 0, shirt.variant!.id, 2),
      rewardSelection(badge.row.id, 'DIGITAL', 1),
      // Votes and targets never ship, so they never reach the shipping rows.
      {
        kind: 'POLL_VOTE',
        target_id: 'option',
        poll_id: 'poll',
        amount_cents: 500,
        insertion_order: 2,
      },
      { kind: 'TARGET', target_id: 'target', amount_cents: 500, insertion_order: 3 },
    ]);
    expect(items).toEqual([
      {
        rewardId: shirt.row.id,
        variantId: shirt.variant!.id,
        quantity: 2,
        label: 'Race Tee (colour=Black, size=Large)',
      },
    ]);
    const text = shippingListDescription(items)!;
    expect(text).toBe('2× Race Tee (colour=Black, size=Large)');
    // Non-shipping items and money stay out of the packer's list.
    expect(text).not.toContain('Profile Badge');
    expect(text).not.toContain('$');
  });

  it('keeps one row per variant when one reward is chosen in two variants', async () => {
    const shirt = await createReward({
      title: 'Race Tee',
      type: 'PHYSICAL',
      cost_cents: 1500,
      quantity_total: 100,
      event_id: DEFAULT_EVENT_ID,
      variants: [
        { options: { colour: 'Black', size: 'Large' }, sort_order: 0 },
        { options: { colour: 'Black', size: 'Medium' }, sort_order: 1 },
      ],
    });
    rewards.push(shirt.id);
    const large = shirt.variants.find(
      (variant) => variant.options_key === 'colour=Black|size=Large',
    )!;
    const medium = shirt.variants.find(
      (variant) => variant.options_key === 'colour=Black|size=Medium',
    )!;
    const items = await rows([
      rewardSelection(shirt.id, 'PHYSICAL', 0, large.id),
      rewardSelection(shirt.id, 'PHYSICAL', 1, medium.id),
    ]);
    // Two sellable units stay two rows, each with its own options and variant id,
    // so a packer packs one of each and Stripe gets one line item per unit.
    expect(items.map((item) => [item.label, item.variantId, item.quantity])).toEqual([
      ['Race Tee (colour=Black, size=Large)', large.id, 1],
      ['Race Tee (colour=Black, size=Medium)', medium.id, 1],
    ]);
    expect(shippingListDescription(items)).toBe(
      '1× Race Tee (colour=Black, size=Large); 1× Race Tee (colour=Black, size=Medium)',
    );
  });

  it('merges repeated lines of the same variant into one row', async () => {
    const shirt = await reward('Race Tee', 'PHYSICAL', { size: 'Large' });
    const items = await rows([
      rewardSelection(shirt.row.id, 'PHYSICAL', 0, shirt.variant!.id, 1),
      rewardSelection(shirt.row.id, 'PHYSICAL', 1, shirt.variant!.id, 2),
    ]);
    expect(items).toEqual([
      {
        rewardId: shirt.row.id,
        variantId: shirt.variant!.id,
        quantity: 3,
        label: 'Race Tee (size=Large)',
      },
    ]);
    expect(shippingListDescription(items)).toBe('3× Race Tee (size=Large)');
  });

  it('follows the donor review order, not the stored row order', async () => {
    const first = await reward('Second Shirt', 'PHYSICAL');
    const second = await reward('Third Shirt', 'PHYSICAL');
    const items = await rows([
      rewardSelection(second.row.id, 'PHYSICAL', 1),
      rewardSelection(first.row.id, 'PHYSICAL', 0),
    ]);
    expect(items.map((item) => item.label)).toEqual(['Second Shirt', 'Third Shirt']);
  });

  it('fits the PaymentIntent limit instead of failing the create', async () => {
    const long = await reward('Very Long Shirt '.repeat(80), 'PHYSICAL');
    const items = await rows([rewardSelection(long.row.id, 'PHYSICAL', 0)]);
    const text = shippingListDescription(items)!;
    expect(Array.from(text)).toHaveLength(PAYMENT_DESCRIPTION_MAX);
    expect(text.endsWith('…')).toBe(true);
  });

  it('still keeps a shippable row whose definition or catalog row is gone', async () => {
    const shirt = await reward('Race Tee', 'PHYSICAL', { size: 'Large' });
    // A corrupt option definition degrades to the bare title: the create is the
    // last step before a donor can pay, so it must never throw here.
    await prisma.rewardVariant.update({
      where: { id: shirt.variant!.id },
      data: { options: 'not json' },
    });
    const corrupt = await rows([rewardSelection(shirt.row.id, 'PHYSICAL', 0, shirt.variant!.id)]);
    expect(corrupt[0]!.label).toBe('Race Tee');
    // A vanished reward row keeps the row with a neutral title rather than throwing.
    await prisma.reward.delete({ where: { id: shirt.row.id } });
    const orphan = await rows([rewardSelection(shirt.row.id, 'PHYSICAL', 0, shirt.variant!.id)]);
    expect(orphan[0]!.label).toBe('reward');
  });

  it('has no rows when nothing ships', async () => {
    expect(await prisma.$transaction((tx) => pledgeShippingItems(tx, null))).toEqual([]);
    expect(await rows([])).toEqual([]);
    const badge = await reward('Profile Badge', 'DIGITAL');
    const items = await rows([
      rewardSelection(badge.row.id, 'DIGITAL', 0),
      {
        kind: 'POLL_VOTE',
        target_id: 'option',
        poll_id: 'poll',
        amount_cents: 500,
        insertion_order: 1,
      },
      { kind: 'TARGET', target_id: 'target', amount_cents: 500, insertion_order: 2 },
    ]);
    expect(items).toEqual([]);
    expect(shippingListDescription(items)).toBeNull();
  });
});
