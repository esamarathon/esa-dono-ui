import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  THEME_VARIANT_KEY,
  applyVariant,
  isThemeVariant,
  readThemeVariant,
  variantSeason,
  writeThemeVariant,
} from '../../src/lib/themeVariant';

describe('theme variant preference', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('defaults to the seasonal variant when nothing is stored (#402)', () => {
    expect(readThemeVariant()).toBe('seasonal');
  });

  it('reads and writes both variants', () => {
    for (const variant of ['seasonal', 'default'] as const) {
      writeThemeVariant(variant);
      expect(localStorage.getItem(THEME_VARIANT_KEY)).toBe(variant);
      expect(readThemeVariant()).toBe(variant);
    }
  });

  it('falls back to seasonal for an unknown or retired stored value', () => {
    localStorage.setItem(THEME_VARIANT_KEY, 'neon');
    expect(readThemeVariant()).toBe('seasonal');
    expect(isThemeVariant('neon')).toBe(false);
    // the retired colourblind variant is no longer a valid choice
    expect(isThemeVariant('colorblind')).toBe(false);
    localStorage.setItem(THEME_VARIANT_KEY, 'colorblind');
    expect(readThemeVariant()).toBe('seasonal');
  });

  it('migrates the old #324 season preference to a variant', () => {
    localStorage.setItem('dono_season', 'winter');
    expect(readThemeVariant()).toBe('seasonal');
    // `off` was an explicit opt-out: it maps to `default` (standard).
    localStorage.setItem('dono_season', 'off');
    expect(readThemeVariant()).toBe('default');
    // an explicit variant wins over the legacy key
    localStorage.setItem(THEME_VARIANT_KEY, 'default');
    expect(readThemeVariant()).toBe('default');
  });

  it('never throws when localStorage is broken', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readThemeVariant()).toBe('seasonal');
    expect(() => writeThemeVariant('seasonal')).not.toThrow();
  });
});

describe('variantSeason', () => {
  it('resolves a season only for the seasonal variant', () => {
    expect(variantSeason('seasonal', 0)).toBe('winter');
    expect(variantSeason('seasonal', 6)).toBe('summer');
    expect(variantSeason('seasonal', 3)).toBeNull();
    expect(variantSeason('default', 0)).toBeNull();
  });
});

describe('applyVariant', () => {
  it('clears a stale data-variant attribute from an earlier version', () => {
    const root = document.createElement('html');
    root.dataset.variant = 'colorblind';
    applyVariant('seasonal', root);
    expect(root.hasAttribute('data-variant')).toBe(false);
    applyVariant('default', root);
    expect(root.hasAttribute('data-variant')).toBe(false);
  });
});
