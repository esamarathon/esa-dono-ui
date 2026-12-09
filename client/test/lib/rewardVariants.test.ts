import { describe, expect, it } from 'vitest';
import { optionsTextWithNames, siblingQuantity, stepperMax } from '../../src/lib/rewardVariants';
import type { RewardVariant } from '../../src/types';

const shared = {
  quantity_total: 5,
  quantity_claimed: 0,
  max_per_donation: null,
  remaining_per_account: null,
};
const variant = (id: string, overrides: Partial<RewardVariant> = {}) =>
  ({
    id,
    options: '{}',
    options_key: id,
    quantity_total: null,
    quantity_claimed: 0,
    is_active: true,
    ...overrides,
  }) as RewardVariant;

describe('stepperMax with sibling lines', () => {
  it('subtracts units sibling variants already take from the shared pool', () => {
    expect(stepperMax(shared, variant('l'), 0)).toBe(5);
    expect(stepperMax(shared, variant('m'), 4)).toBe(1);
    expect(stepperMax(shared, variant('m'), 9)).toBe(0);
  });

  it('keeps the variant sub-cap on top of the remaining pool', () => {
    expect(stepperMax(shared, variant('m', { quantity_total: 2 }), 1)).toBe(2);
    expect(stepperMax(shared, variant('m', { quantity_total: 2 }), 4)).toBe(1);
  });

  it('does not sum per-donation or per-account caps across variants', () => {
    const capped = { ...shared, quantity_total: null, max_per_donation: 3 };
    expect(stepperMax(capped, variant('m', { remaining_per_account: 2 }), 3)).toBe(2);
    expect(stepperMax(capped, variant('m'), 3)).toBe(3);
  });
});

describe('optionsTextWithNames', () => {
  it('names each attribute and sorts by name', () => {
    expect(optionsTextWithNames({ size: 'Small' })).toBe('size: Small');
    expect(optionsTextWithNames({ size: 'Large', color: 'Black' })).toBe(
      'color: Black · size: Large',
    );
  });
});

describe('siblingQuantity', () => {
  const lines = [
    { kind: 'REWARD', target_id: 'r', variant_id: 'l', quantity: 4 },
    { kind: 'REWARD', target_id: 'r', variant_id: 'm', quantity: 2 },
    { kind: 'REWARD', target_id: 'other', variant_id: 'l', quantity: 7 },
    { kind: 'GOAL', target_id: 'r', variant_id: null, quantity: 9 },
  ];
  it('sums the other variant lines of the same reward only', () => {
    expect(siblingQuantity(lines, 'r', 'm')).toBe(4);
    expect(siblingQuantity(lines, 'r', 'l')).toBe(2);
    expect(siblingQuantity(lines, 'r', 's')).toBe(6);
  });
});
