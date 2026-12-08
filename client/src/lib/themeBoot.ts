/* ─── Pre-paint seasonal overlay (#449) ───
 * `data-theme` is settled before the bundle runs (index.html mirrors
 * src/lib/theme.ts, #198), but the seasonal overlay is not: `data-season` needs
 * the `seasonal-themes` flag and the Event themes, and both arrive over the
 * network. So a seasonal visitor would watch the default palette replace itself
 * on every load. The provider therefore records the overlay it applied, and
 * index.html replays that recording before the first paint; the provider
 * corrects it once the flag and the Event list are known.
 *
 * The recording holds the variant it was made for, so a variant change can
 * never replay another variant's overlay, and it is only written from a
 * resolved answer — never from a replayed one. A recording can still be one
 * site-wide change stale (the flag toggled off, an Event theme edited, the
 * calendar month rolled over) for the moment before the fetch lands; the
 * alternative is a guaranteed flash for everyone, every load. */

import { readStorage, writeStorage } from './storage';
import type { Season } from './season';
import type { ThemeVariant } from './themeVariant';

export const THEME_BOOT_KEY = 'dono_theme_boot';

/** The overlay the provider applied, and the variant it applied it for. */
export interface ThemeBootSnapshot {
  variant: ThemeVariant;
  season: Season | null;
}

/** Record the applied overlay so index.html can paint it before the bundle runs. */
export function writeThemeBoot(snapshot: ThemeBootSnapshot): void {
  writeStorage(THEME_BOOT_KEY, JSON.stringify(snapshot));
}

/**
 * The recorded season for `variant`; null when there is none, when storage is
 * broken or holds garbage, and when the recording was made for another variant.
 */
export function readThemeBootSeason(variant: ThemeVariant): Season | null {
  const raw = readStorage(THEME_BOOT_KEY);
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const snapshot = parsed as Partial<ThemeBootSnapshot> | null;
  if (!snapshot || snapshot.variant !== variant) return null;
  return snapshot.season === 'winter' || snapshot.season === 'summer' ? snapshot.season : null;
}
