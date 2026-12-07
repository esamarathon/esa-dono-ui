/* ─── Theme variants (#330) ───
 * The donor picks `seasonal` (the default choice), `standard` (the `default`
 * variant, the opt-out of the seasonal changes) or `colorblind`. `seasonal`
 * follows the calendar unless an Event theme overrides it (#402); `standard`
 * takes the Event theme but never the calendar; `colorblind` takes no seasonal
 * swap and paints the kit's `colour-blind-mode` palette (marketing
 * `seasonal-logos/kits/`, the `<theme>_Palette.json` files). The choice is stored per browser
 * (defensively, like the theme mode key); `colorblind` is applied as
 * `data-variant="colorblind"` on the document root while a live season is
 * `data-season="winter|summer"`. */

import { seasonForMonth, type Season } from './season';
import { readStorage, writeStorage } from './storage';

export type ThemeVariant = 'default' | 'seasonal' | 'colorblind';

export const THEME_VARIANT_KEY = 'dono_theme_variant';

/** The pre-#330 season key, kept only to migrate an existing choice. */
const LEGACY_SEASON_KEY = 'dono_season';

const THEME_VARIANTS: ReadonlyArray<ThemeVariant> = ['default', 'seasonal', 'colorblind'];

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

/** The stored variant; `seasonal` (the default choice) when unset, invalid, or storage is broken. */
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

/** Apply the variant to the document root; only colourblind needs an attribute. */
export function applyVariant(
  variant: ThemeVariant,
  root: HTMLElement = document.documentElement,
): void {
  if (variant === 'colorblind') root.dataset.variant = 'colorblind';
  else delete root.dataset.variant;
}
