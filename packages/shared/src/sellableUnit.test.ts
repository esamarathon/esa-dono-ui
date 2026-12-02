import { describe, expect, it } from 'vitest';
import {
  effectiveStock,
  remainingQuota,
  sameVariant,
  sellableUnits,
  unitKey,
} from './sellableUnit.js';

const variantA = { id: 'v-a', quantity_total: 5, quantity_claimed: 2, is_active: true };
const variantB = { id: 'v-b', quantity_total: null, quantity_claimed: 0, is_active: false };

describe('sellableUnits', () => {
  it('returns one base unit for a variant-less reward', () => {
    const reward = { id: 'r1', variants: [] as never[] };
    const units = sellableUnits(reward);
    expect(units).toEqual([{ reward, variant: null }]);
  });

  it('returns one unit per variant row when the reward has rows', () => {
    const reward = { id: 'r1', variants: [variantA, variantB] };
    const units = sellableUnits(reward);
    expect(units.map((u) => u.variant)).toEqual([variantA, variantB]);
    expect(units.every((u) => u.reward === reward)).toBe(true);
  });

  it('keeps inactive rows in the unit list instead of falling back to the base unit', () => {
    const reward = { id: 'r1', variants: [{ ...variantA, is_active: false }] };
    const units = sellableUnits(reward);
    expect(units).toHaveLength(1);
    expect(units[0]!.variant?.id).toBe('v-a');
  });

  it('treats an absent variants field like no rows', () => {
    expect(sellableUnits({ id: 'r1' })).toEqual([{ reward: { id: 'r1' }, variant: null }]);
  });
});

describe('unitKey', () => {
  it('keys a variant unit by reward and variant', () => {
    expect(unitKey('r1', 'v-a')).toBe('r1:v-a');
  });

  it('keys the variant-less base unit with an empty segment', () => {
    expect(unitKey('r1', null)).toBe('r1:');
    expect(unitKey('r1')).toBe('r1:');
  });
});

describe('sameVariant', () => {
  it('treats absent, null and undefined as the same variant-less unit', () => {
    expect(sameVariant(null, undefined)).toBe(true);
    expect(sameVariant(undefined, null)).toBe(true);
    expect(sameVariant('v-a', 'v-a')).toBe(true);
    expect(sameVariant('v-a', 'v-b')).toBe(false);
    expect(sameVariant('v-a', null)).toBe(false);
  });
});

describe('remainingQuota', () => {
  it('is null when uncapped and never negative', () => {
    expect(remainingQuota(null, 9)).toBeNull();
    expect(remainingQuota(2, 0)).toBe(2);
    expect(remainingQuota(2, 2)).toBe(0);
    expect(remainingQuota(2, 5)).toBe(0);
  });
});

describe('effectiveStock', () => {
  it('is the shared pool when the unit has no sub-cap', () => {
    expect(effectiveStock({ quantity_total: 5, quantity_claimed: 2 }, variantB)).toBe(3);
  });

  it('is unlimited when the shared pool is unlimited and the unit has no sub-cap', () => {
    expect(effectiveStock({ quantity_total: null, quantity_claimed: 9 })).toBe(Infinity);
  });

  it('applies the variant sub-cap when it binds', () => {
    expect(effectiveStock({ quantity_total: 50, quantity_claimed: 0 }, variantA)).toBe(3);
  });

  it('applies the shared pool when it binds', () => {
    expect(effectiveStock({ quantity_total: 5, quantity_claimed: 4 }, variantA)).toBe(1);
  });

  it('never goes below zero and clips staged quantities via quantity_claimed', () => {
    expect(effectiveStock({ quantity_total: 5, quantity_claimed: 9 })).toBe(0);
    // Two units staged in one request count as already claimed (pledge clip).
    expect(
      effectiveStock(
        { quantity_total: 5, quantity_claimed: 2 + 2 },
        { quantity_total: null, quantity_claimed: 2 },
      ),
    ).toBe(1);
    expect(
      effectiveStock(
        { quantity_total: 5, quantity_claimed: 2 },
        { quantity_total: null, quantity_claimed: 2 + 2 },
      ),
    ).toBe(3);
  });
});
