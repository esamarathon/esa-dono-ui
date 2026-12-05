// Light/dark mode preference (#198). The mode is stored per browser in
// localStorage (defensively, via src/lib/storage.ts: a broken or blocked
// localStorage never throws) and applied to the document root as
// `data-theme`, which drives the semantic tokens in src/index.css. The default
// mode is `system`: follow prefers-color-scheme until the user picks an
// explicit mode.

import { readStorage, writeStorage } from './storage';
import type { Season } from './season';

export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_MODE_KEY = 'dono_theme_mode';

const THEME_MODES: ReadonlyArray<ThemeMode> = ['system', 'light', 'dark'];

export function isThemeMode(value: unknown): value is ThemeMode {
  return THEME_MODES.includes(value as ThemeMode);
}

/** The stored mode; `system` when unset, invalid, or storage is broken. */
export function readThemeMode(): ThemeMode {
  const stored = readStorage(THEME_MODE_KEY);
  return isThemeMode(stored) ? stored : 'system';
}

/** Remember the mode; a broken or blocked store never throws. */
export function writeThemeMode(mode: ThemeMode): void {
  writeStorage(THEME_MODE_KEY, mode);
}

/** The OS-level preference: light when prefers-color-scheme says so. */
export function systemPrefersLight(): boolean {
  try {
    return window.matchMedia?.('(prefers-color-scheme: light)').matches ?? false;
  } catch {
    return false;
  }
}

/** A stored mode becomes a concrete theme; `system` follows the OS. */
export function resolveTheme(mode: ThemeMode, systemLight: boolean): ResolvedTheme {
  if (mode === 'light' || mode === 'dark') return mode;
  return systemLight ? 'light' : 'dark';
}

/** The ESA emblem designed for the given background (issue #198).
 *
 * Off-season that is the base kit's two editions: the neon mark for dark
 * grounds and the keyline mark for light grounds. A live season swaps in the
 * emblem of the season kit's theme for that ground — the transparent edition of
 * Winter Aurora / Ski and Summer NightDrive / Beach, copied unchanged from
 * `marketing/seasonal-logos/kits/` (#324) apart from the trailing whitespace the
 * pre-commit hook trims. The kits' usage guide sets an 80 px
 * minimum for the Emblem, so the navbar slot uses navMarkSrcFor instead. */
export function emblemSrcFor(theme: ResolvedTheme, season: Season | null = null): string {
  return season ? `/brand/emblem-${season}-${theme}.svg` : `/brand/emblem-${theme}.svg`;
}

/** The mark for the 40 px navbar slot.
 *
 * The seasonal kits assign "favicons, small UI, pattern fills" to the Cube
 * (24 px minimum) and the Emblem to profile pictures and watermarks (80 px
 * minimum), so a live season puts the season kit's Cube here. Off-season keeps
 * the base emblem: the ESA Marathon kit sets no minimum for its own mark. */
export function navMarkSrcFor(theme: ResolvedTheme, season: Season | null = null): string {
  return season ? `/brand/cube-${season}-${theme}.svg` : `/brand/emblem-${theme}.svg`;
}

/** Apply the resolved theme to the document root (drives the CSS tokens). */
export function applyTheme(
  theme: ResolvedTheme,
  root: HTMLElement = document.documentElement,
): void {
  root.dataset.theme = theme;
}
