import { describe, it, expect } from 'vitest';
import { applySeason, seasonForMonth } from '../../src/lib/season';

describe('season for a calendar month', () => {
  it('maps December–February to winter and June–August to summer', () => {
    expect(seasonForMonth(11)).toBe('winter'); // December
    expect(seasonForMonth(0)).toBe('winter'); // January
    expect(seasonForMonth(1)).toBe('winter'); // February
    expect(seasonForMonth(5)).toBe('summer'); // June
    expect(seasonForMonth(6)).toBe('summer'); // July
    expect(seasonForMonth(7)).toBe('summer'); // August
  });

  it('has no seasonal theme in the shoulder months', () => {
    for (const month of [2, 3, 4, 8, 9, 10]) {
      expect(seasonForMonth(month)).toBeNull();
    }
  });
});

describe('applySeason', () => {
  it('sets data-season for an active season and removes it otherwise', () => {
    const root = document.createElement('html');
    applySeason('winter', root);
    expect(root.dataset.season).toBe('winter');
    applySeason('summer', root);
    expect(root.dataset.season).toBe('summer');
    applySeason(null, root);
    expect(root.dataset.season).toBeUndefined();
    expect(root.hasAttribute('data-season')).toBe(false);
  });
});
