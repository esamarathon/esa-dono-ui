import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  BOUND_EVENT_CHANGE,
  BOUND_EVENT_KEY,
  THEME_MODE_KEY,
  applyTheme,
  emblemSrcFor,
  isThemeMode,
  navMarkSrcFor,
  readBoundEventId,
  readThemeMode,
  resolveSeason,
  resolveTheme,
  siteEventTheme,
  writeBoundEventId,
  writeThemeMode,
  type ThemedEvent,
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

const themed = (id: string, theme: 'winter' | 'summer' | null): ThemedEvent => ({ id, theme });

describe('bound Event binding (#402)', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('reads the bound Event id the donate flow persists', () => {
    expect(readBoundEventId()).toBeNull();
    sessionStorage.setItem(BOUND_EVENT_KEY, 'e1');
    expect(readBoundEventId()).toBe('e1');
  });

  it('never throws when session storage is broken', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readBoundEventId()).toBeNull();
  });

  it('writes the binding and announces it', () => {
    const onChange = vi.fn();
    window.addEventListener(BOUND_EVENT_CHANGE, onChange);
    try {
      writeBoundEventId('e2');
      expect(sessionStorage.getItem(BOUND_EVENT_KEY)).toBe('e2');
      expect(onChange).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(BOUND_EVENT_CHANGE, onChange);
    }
  });

  it('never throws when session storage blocks the write', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => writeBoundEventId('e2')).not.toThrow();
  });
});

describe('siteEventTheme (#402): Event winter/summer/none x 0/1/2+ active Events', () => {
  it('has no Event branding with no active Event', () => {
    expect(siteEventTheme([], null)).toBeNull();
    expect(siteEventTheme([], 'stale')).toBeNull();
  });

  it('brands the site with the single active Event theme (winter, summer, none)', () => {
    expect(siteEventTheme([themed('e1', 'winter')], null)).toBe('winter');
    expect(siteEventTheme([themed('e1', 'summer')], null)).toBe('summer');
    expect(siteEventTheme([themed('e1', null)], null)).toBeNull();
  });

  it('has no Event branding with 2+ active Events and no selection', () => {
    expect(siteEventTheme([themed('e1', 'winter'), themed('e2', 'summer')], null)).toBeNull();
    expect(siteEventTheme([themed('e1', 'winter'), themed('e2', 'summer')], 'stale')).toBeNull();
  });

  it('uses the bound Event theme while 2+ are active (winter, summer, none)', () => {
    const active = [themed('e1', 'winter'), themed('e2', 'summer'), themed('e3', null)];
    expect(siteEventTheme(active, 'e1')).toBe('winter');
    expect(siteEventTheme(active, 'e2')).toBe('summer');
    // a bound Event without a theme beats the other active Events' themes
    expect(siteEventTheme(active, 'e3')).toBeNull();
  });

  it('ignores a stale binding: the single active Event still brands the site', () => {
    expect(siteEventTheme([themed('e1', 'summer')], 'stale')).toBe('summer');
  });
});

describe('resolveSeason (#402): Event theme x default/seasonal/colorblind, Event overrides calendar', () => {
  it('applies the Event theme for the default variant, overriding the calendar', () => {
    // June is calendar summer; December is calendar winter
    expect(resolveSeason('default', 'winter', 6, true)).toBe('winter');
    expect(resolveSeason('default', 'summer', 0, true)).toBe('summer');
  });

  it('lets the Event theme override the calendar for the seasonal variant too', () => {
    expect(resolveSeason('seasonal', 'winter', 6, true)).toBe('winter');
    expect(resolveSeason('seasonal', 'summer', 0, true)).toBe('summer');
  });

  it('never swaps the colorblind variant, even with an Event theme', () => {
    expect(resolveSeason('colorblind', 'winter', 0, true)).toBeNull();
    expect(resolveSeason('colorblind', 'summer', 6, true)).toBeNull();
    expect(resolveSeason('colorblind', null, 0, true)).toBeNull();
  });

  it('falls back to the calendar with no Event theme (seasonal variant only)', () => {
    expect(resolveSeason('seasonal', null, 0, true)).toBe('winter');
    expect(resolveSeason('seasonal', null, 6, true)).toBe('summer');
    expect(resolveSeason('seasonal', null, 3, true)).toBeNull();
    // the default variant keeps its no-overlay look without an Event theme
    expect(resolveSeason('default', null, 0, true)).toBeNull();
    expect(resolveSeason('default', null, 6, true)).toBeNull();
  });

  it('is off site-wide while the seasonal-themes flag is off, Event theme and calendar alike', () => {
    expect(resolveSeason('default', 'winter', 0, false)).toBeNull();
    expect(resolveSeason('seasonal', 'summer', 6, false)).toBeNull();
    expect(resolveSeason('seasonal', null, 0, false)).toBeNull();
  });
});
