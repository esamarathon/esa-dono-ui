// Seasonal themes (#324): an overlay on top of the light/dark mode. The
// season is a per-browser preference (default `auto`), resolved against the
// calendar, applied as `data-season` on the document root, and shown only
// while the site-wide `seasonal-themes` feature flag is enabled — the flag is
// the admin-level switch, the preference here includes the user-level `off`.
// The overlay itself lives in src/index.css ([data-theme][data-season]
// token blocks); `data-season` is absent when no seasonal theme applies.

export type Season = 'winter' | 'summer';
export type SeasonPref = 'auto' | 'off' | Season;

export const SEASON_PREF_KEY = 'dono_season';

const SEASON_PREFS: ReadonlyArray<SeasonPref> = ['auto', 'off', 'winter', 'summer'];

/** Winter (Dec–Feb) and Summer (Jun–Aug) on the northern-hemisphere calendar. */
const SEASON_MONTHS: Record<number, Season> = {
  11: 'winter',
  0: 'winter',
  1: 'winter',
  5: 'summer',
  6: 'summer',
  7: 'summer',
};

export function isSeasonPref(value: unknown): value is SeasonPref {
  return SEASON_PREFS.includes(value as SeasonPref);
}

/** The stored preference; `auto` when unset, invalid, or storage is broken. */
export function readSeasonPref(): SeasonPref {
  try {
    const stored = localStorage.getItem(SEASON_PREF_KEY);
    return isSeasonPref(stored) ? stored : 'auto';
  } catch {
    return 'auto';
  }
}

/** Remember the preference; a broken or blocked store never throws. */
export function writeSeasonPref(pref: SeasonPref): void {
  try {
    localStorage.setItem(SEASON_PREF_KEY, pref);
  } catch {
    // The choice still holds for this visit; only the persistence is lost.
  }
}

/** The season a calendar month (0–11, `Date#getMonth`) belongs to, if any. */
export function seasonForMonth(month: number): Season | null {
  return SEASON_MONTHS[month] ?? null;
}

/** A stored preference becomes a concrete season, or `null` for no overlay. */
export function resolveSeason(pref: SeasonPref, month: number): Season | null {
  if (pref === 'off') return null;
  if (pref === 'auto') return seasonForMonth(month);
  return pref;
}

/** Apply the season to the document root; absent means the base theme. */
export function applySeason(
  season: Season | null,
  root: HTMLElement = document.documentElement,
): void {
  if (season) root.dataset.season = season;
  else delete root.dataset.season;
}
