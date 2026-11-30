import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  SEASON_PREF_KEY,
  applySeason,
  isSeasonPref,
  readSeasonPref,
  resolveSeason,
  seasonForMonth,
  writeSeasonPref,
} from '../../src/lib/season';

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

describe('resolveSeason', () => {
  it('auto follows the calendar', () => {
    expect(resolveSeason('auto', 0)).toBe('winter');
    expect(resolveSeason('auto', 6)).toBe('summer');
    expect(resolveSeason('auto', 3)).toBeNull();
  });

  it('off disables the overlay in every month', () => {
    expect(resolveSeason('off', 0)).toBeNull();
    expect(resolveSeason('off', 6)).toBeNull();
  });

  it('an explicit season overrides the calendar', () => {
    expect(resolveSeason('winter', 6)).toBe('winter');
    expect(resolveSeason('summer', 0)).toBe('summer');
  });
});

describe('season preference', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('defaults to auto when nothing is stored', () => {
    expect(readSeasonPref()).toBe('auto');
  });

  it('reads and writes a stored preference', () => {
    writeSeasonPref('summer');
    expect(localStorage.getItem(SEASON_PREF_KEY)).toBe('summer');
    expect(readSeasonPref()).toBe('summer');
  });

  it('falls back to auto for an unknown stored value', () => {
    localStorage.setItem(SEASON_PREF_KEY, 'monsoon');
    expect(readSeasonPref()).toBe('auto');
    expect(isSeasonPref('monsoon')).toBe(false);
    expect(isSeasonPref('off')).toBe(true);
  });

  it('never throws when localStorage is broken', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readSeasonPref()).toBe('auto');
    expect(() => writeSeasonPref('winter')).not.toThrow();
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
