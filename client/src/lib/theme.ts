// Light/dark mode preference (#198). The mode is stored per browser in
// localStorage (defensively, via src/lib/storage.ts: a broken or blocked
// localStorage never throws) and applied to the document root as
// `data-theme`, which drives the semantic tokens in src/index.css. The default
// mode is `system`: follow prefers-color-scheme until the user picks an
// explicit mode.

import { readStorage, writeStorage } from './storage';
import type { Season } from './season';
import { variantSeason, type ThemeVariant } from './themeVariant';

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

// ─── Event theme (#402) ───
// The Event the donate flow is bound to (#399) carries the site's seasonal
// theme: its admin-set `theme` overrides the calendar season site-wide. The
// donate flow persists the bound Event id at BOUND_EVENT_KEY and the writers
// dispatch BOUND_EVENT_CHANGE right after setting it, so the theme follows
// live when the binding changes.

/** Session-storage key of the bound Event id (set by the donate flow, #399). */
export const BOUND_EVENT_KEY = 'donation_event_v1';

/** Window event announcing a BOUND_EVENT_CHANGE write (the writers dispatch it). */
export const BOUND_EVENT_CHANGE = 'dono:bound-event';

/** The bound Event id; null when unbound or session storage is broken. */
export function readBoundEventId(): string | null {
  try {
    return sessionStorage.getItem(BOUND_EVENT_KEY);
  } catch {
    return null;
  }
}

/**
 * Bind the donate flow to an Event and announce it with BOUND_EVENT_CHANGE. A
 * broken or blocked session storage never throws: the binding then holds for
 * this page only.
 */
export function writeBoundEventId(id: string): void {
  try {
    sessionStorage.setItem(BOUND_EVENT_KEY, id);
  } catch {
    // Only the persistence is lost.
  }
  window.dispatchEvent(new Event(BOUND_EVENT_CHANGE));
}

/** The theme-bearing part of a public Event (#402). */
export interface ThemedEvent {
  id: string;
  theme: Season | null;
}

/**
 * The Event theme that brands the site (#402): the bound Event's theme while
 * one is bound, else the single active Event's theme. With 2+ active Events
 * and no selection (or none active) there is no Event branding.
 */
export function siteEventTheme(
  activeEvents: ReadonlyArray<ThemedEvent>,
  boundEventId: string | null,
): Season | null {
  const bound = boundEventId ? activeEvents.find((event) => event.id === boundEventId) : undefined;
  if (bound) return bound.theme;
  return activeEvents.length === 1 ? (activeEvents[0]?.theme ?? null) : null;
}

/**
 * The seasonal overlay for the site (#402): the `seasonal-themes` feature flag
 * is the site-wide switch — while it is off there is no seasonal overlay at all
 * (neither an Event theme nor the calendar season). While it is on, an Event
 * theme overrides the calendar season; with no Event theme the calendar decides
 * as before (only the `seasonal` variant yields a calendar season). The
 * `colorblind` variant never takes a seasonal swap.
 */
export function resolveSeason(
  variant: ThemeVariant,
  eventTheme: Season | null,
  month: number,
  seasonalThemesEnabled: boolean,
): Season | null {
  if (!seasonalThemesEnabled || variant === 'colorblind') return null;
  return eventTheme ?? variantSeason(variant, month);
}
