/* ─── Theme variants (#330) ───
 * The donor picks `seasonal` (the default choice) or `standard` (the `default`
 * variant, the opt-out of the seasonal changes). `seasonal` follows the calendar
 * unless an Event theme overrides it (#402); `standard` takes the Event theme
 * but never the calendar. The choice is stored per browser (defensively, like
 * the theme mode key) and needs no attribute on the root: the seasonal overlay
 * is applied as `data-season="winter|summer"`. */

import { seasonForMonth, type Season } from './season';
import { readStorage, writeStorage } from './storage';

export type ThemeVariant = 'default' | 'seasonal';

export const THEME_VARIANT_KEY = 'dono_theme_variant';

/** The pre-#330 season key, kept only to migrate an existing choice. */
const LEGACY_SEASON_KEY = 'dono_season';

const THEME_VARIANTS: ReadonlyArray<ThemeVariant> = ['default', 'seasonal'];

/** Old `dono_season` values map onto the single variant choice. */
const LEGACY_SEASON_VARIANTS: Record<string, ThemeVariant> = {
  auto: 'seasonal',
  winter: 'seasonal',
  summer: 'seasonal',
  off: 'default',
};

export function isThemeVariant(value: unknown): value is ThemeVariant {
  return THEME_VARIANTS.includes(value as ThemeVariant);
}

/** The stored variant; `seasonal` (the default choice) when unset, invalid (a
 * retired `colorblind` choice included), or storage is broken. */
export function readThemeVariant(): ThemeVariant {
  const stored = readStorage(THEME_VARIANT_KEY);
  if (isThemeVariant(stored)) return stored;
  if (stored === null) {
    // One-time migration from the #324 season preference.
    const legacy = readStorage(LEGACY_SEASON_KEY);
    if (legacy !== null) return LEGACY_SEASON_VARIANTS[legacy] ?? 'seasonal';
  }
  return 'seasonal';
}

/** Remember the variant; a broken or blocked store never throws. */
export function writeThemeVariant(variant: ThemeVariant): void {
  writeStorage(THEME_VARIANT_KEY, variant);
}

/** The concrete seasonal overlay for a variant: only `seasonal` can yield one. */
export function variantSeason(variant: ThemeVariant, month: number): Season | null {
  return variant === 'seasonal' ? seasonForMonth(month) : null;
}

/** Apply the variant to the document root. No variant needs an attribute now;
 * the function stays as the seam ThemeContext uses and clears a stale
 * `data-variant` written by the retired colourblind variant. */
export function applyVariant(
  variant: ThemeVariant,
  root: HTMLElement = document.documentElement,
): void {
  void variant;
  delete root.dataset.variant;
}
