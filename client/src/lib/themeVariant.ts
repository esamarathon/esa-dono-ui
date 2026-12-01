// Theme variant preference (#330): the user picks exactly one of `default`,
// `seasonal` or `colorblind`, stored per browser (defensively, like the theme
// mode key). `seasonal` means the calendar-driven Winter/Summer overlay
// (src/lib/season.ts) and only applies while the site-wide `seasonal-themes`
// feature flag is enabled; `colorblind` swaps the status palette for a
// colourblind-safe one and needs no calendar or flag. The variant is applied
// as `data-variant="colorblind"` on the document root — absent for the other
// two — while a live season is applied as `data-season="winter|summer"`.

import { seasonForMonth, type Season } from './season';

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

/** The stored variant; `default` when unset, invalid, or storage is broken. */
export function readThemeVariant(): ThemeVariant {
  try {
    const stored = localStorage.getItem(THEME_VARIANT_KEY);
    if (isThemeVariant(stored)) return stored;
    if (stored === null) {
      // One-time migration from the #324 season preference.
      const legacy = localStorage.getItem(LEGACY_SEASON_KEY);
      if (legacy !== null) return LEGACY_SEASON_VARIANTS[legacy] ?? 'default';
    }
    return 'default';
  } catch {
    return 'default';
  }
}

/** Remember the variant; a broken or blocked store never throws. */
export function writeThemeVariant(variant: ThemeVariant): void {
  try {
    localStorage.setItem(THEME_VARIANT_KEY, variant);
  } catch {
    // The choice still holds for this visit; only the persistence is lost.
  }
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
