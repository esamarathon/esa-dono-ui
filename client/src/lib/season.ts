// Seasonal themes (#324): the calendar side of the seasonal overlay. The
// per-browser preference lives in src/lib/themeVariant.ts — the user chooses
// `seasonal` there and this module decides which season that means. The
// overlay itself is in src/index.css ([data-theme][data-season] token blocks);
// `data-season` is absent when no seasonal theme applies.

export type Season = 'winter' | 'summer';

/** Winter (Dec–Feb) and Summer (Jun–Aug) on the northern-hemisphere calendar. */
const SEASON_MONTHS: Record<number, Season> = {
  11: 'winter',
  0: 'winter',
  1: 'winter',
  5: 'summer',
  6: 'summer',
  7: 'summer',
};

/** The season a calendar month (0–11, `Date#getMonth`) belongs to, if any. */
export function seasonForMonth(month: number): Season | null {
  return SEASON_MONTHS[month] ?? null;
}

/** Apply the season to the document root; absent means the base theme. */
export function applySeason(
  season: Season | null,
  root: HTMLElement = document.documentElement,
): void {
  if (season) root.dataset.season = season;
  else delete root.dataset.season;
}
