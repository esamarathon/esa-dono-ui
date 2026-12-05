import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  THEME_MODE_KEY,
  applyTheme,
  emblemSrcFor,
  isThemeMode,
  navMarkSrcFor,
  readThemeMode,
  resolveTheme,
  writeThemeMode,
} from '../../src/lib/theme';

describe('theme mode preference', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('defaults to system when nothing is stored', () => {
    expect(readThemeMode()).toBe('system');
  });

  it('reads a stored mode', () => {
    localStorage.setItem(THEME_MODE_KEY, 'light');
    expect(readThemeMode()).toBe('light');
    localStorage.setItem(THEME_MODE_KEY, 'dark');
    expect(readThemeMode()).toBe('dark');
  });

  it('falls back to system for an unknown stored value', () => {
    localStorage.setItem(THEME_MODE_KEY, 'neon');
    expect(readThemeMode()).toBe('system');
    expect(isThemeMode('neon')).toBe(false);
    expect(isThemeMode('light')).toBe(true);
  });

  it('never throws when localStorage is broken', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readThemeMode()).toBe('system');
    expect(() => writeThemeMode('light')).not.toThrow();
  });

  it('persists an explicit mode', () => {
    writeThemeMode('dark');
    expect(localStorage.getItem(THEME_MODE_KEY)).toBe('dark');
  });
});

describe('resolveTheme', () => {
  it('follows the system preference while the mode is system', () => {
    expect(resolveTheme('system', true)).toBe('light');
    expect(resolveTheme('system', false)).toBe('dark');
  });

  it('lets an explicit mode override the system preference', () => {
    expect(resolveTheme('light', false)).toBe('light');
    expect(resolveTheme('dark', true)).toBe('dark');
  });
});

describe('emblem selection', () => {
  it('uses the emblem designed for dark backgrounds in dark mode', () => {
    expect(emblemSrcFor('dark')).toBe('/brand/emblem-dark.svg');
  });

  it('uses the emblem designed for light backgrounds in light mode', () => {
    expect(emblemSrcFor('light')).toBe('/brand/emblem-light.svg');
  });

  it('swaps in the season kit emblem for each season and background (#324)', () => {
    expect(emblemSrcFor('dark', 'winter')).toBe('/brand/emblem-winter-dark.svg');
    expect(emblemSrcFor('light', 'winter')).toBe('/brand/emblem-winter-light.svg');
    expect(emblemSrcFor('dark', 'summer')).toBe('/brand/emblem-summer-dark.svg');
    expect(emblemSrcFor('light', 'summer')).toBe('/brand/emblem-summer-light.svg');
  });

  it('keeps the base kit emblem outside a season', () => {
    expect(emblemSrcFor('dark', null)).toBe('/brand/emblem-dark.svg');
    expect(emblemSrcFor('light', null)).toBe('/brand/emblem-light.svg');
  });
});

describe('navbar mark selection', () => {
  it('keeps the base emblem in the 40px slot outside a season', () => {
    expect(navMarkSrcFor('dark')).toBe('/brand/emblem-dark.svg');
    expect(navMarkSrcFor('light', null)).toBe('/brand/emblem-light.svg');
  });

  it('uses the season kit cube in the 40px slot, under the Emblem minimum (#324)', () => {
    expect(navMarkSrcFor('dark', 'winter')).toBe('/brand/cube-winter-dark.svg');
    expect(navMarkSrcFor('light', 'winter')).toBe('/brand/cube-winter-light.svg');
    expect(navMarkSrcFor('dark', 'summer')).toBe('/brand/cube-summer-dark.svg');
    expect(navMarkSrcFor('light', 'summer')).toBe('/brand/cube-summer-light.svg');
  });
});

describe('applyTheme', () => {
  it('drives the CSS token layer through data-theme on the root', () => {
    const root = document.createElement('html');
    applyTheme('light', root);
    expect(root.dataset.theme).toBe('light');
    applyTheme('dark', root);
    expect(root.dataset.theme).toBe('dark');
  });
});
