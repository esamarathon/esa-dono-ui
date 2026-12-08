import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { THEME_BOOT_KEY, readThemeBootSeason, writeThemeBoot } from '../../src/lib/themeBoot';
import type { Season } from '../../src/lib/season';

describe('recorded pre-paint overlay (#449)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('reads back the season recorded for the variant it was recorded for', () => {
    writeThemeBoot({ variant: 'seasonal', season: 'winter' });
    expect(readThemeBootSeason('seasonal')).toBe('winter');
    writeThemeBoot({ variant: 'default', season: 'summer' });
    expect(readThemeBootSeason('default')).toBe('summer');
  });

  it('records no season when the overlay has none', () => {
    writeThemeBoot({ variant: 'colorblind', season: null });
    expect(readThemeBootSeason('colorblind')).toBeNull();
  });

  it('ignores a recording made for another variant', () => {
    writeThemeBoot({ variant: 'default', season: 'winter' });
    expect(readThemeBootSeason('seasonal')).toBeNull();
    expect(readThemeBootSeason('colorblind')).toBeNull();
  });

  it('has no recording on a first visit', () => {
    expect(readThemeBootSeason('seasonal')).toBeNull();
  });

  it('ignores garbage instead of throwing', () => {
    for (const raw of ['{', 'null', '["winter"]', '{"variant":"seasonal","season":"autumn"}']) {
      localStorage.setItem(THEME_BOOT_KEY, raw);
      expect(readThemeBootSeason('seasonal')).toBeNull();
    }
  });

  it('accepts only the two seasons it can paint', () => {
    for (const season of ['winter', 'summer'] as ReadonlyArray<Season>) {
      writeThemeBoot({ variant: 'seasonal', season });
      expect(readThemeBootSeason('seasonal')).toBe(season);
    }
  });

  it('never throws when localStorage is broken', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readThemeBootSeason('seasonal')).toBeNull();
    expect(() => writeThemeBoot({ variant: 'seasonal', season: 'winter' })).not.toThrow();
  });
});
