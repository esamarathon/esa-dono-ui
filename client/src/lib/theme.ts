// Light/dark mode preference (#198). The mode is stored per browser in
// localStorage (defensively, like BroadcastBanner's dismissal key: a broken or
// blocked localStorage never throws) and applied to the document root as
// `data-theme`, which drives the semantic tokens in src/index.css. The default
// mode is `system`: follow prefers-color-scheme until the user picks an
// explicit mode.

export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_MODE_KEY = 'dono_theme_mode';

const THEME_MODES: ReadonlyArray<ThemeMode> = ['system', 'light', 'dark'];

export function isThemeMode(value: unknown): value is ThemeMode {
  return THEME_MODES.includes(value as ThemeMode);
}

/** The stored mode; `system` when unset, invalid, or storage is broken. */
export function readThemeMode(): ThemeMode {
  try {
    const stored = localStorage.getItem(THEME_MODE_KEY);
    return isThemeMode(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}

/** Remember the mode; a broken or blocked store never throws. */
export function writeThemeMode(mode: ThemeMode): void {
  try {
    localStorage.setItem(THEME_MODE_KEY, mode);
  } catch {
    // The choice still holds for this visit; only the persistence is lost.
  }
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

/** The ESA emblem designed for the given background (issue #198). */
export function emblemSrcFor(theme: ResolvedTheme): string {
  return theme === 'light' ? '/brand/emblem-light.svg' : '/brand/emblem-dark.svg';
}

/** Apply the resolved theme to the document root (drives the CSS tokens). */
export function applyTheme(
  theme: ResolvedTheme,
  root: HTMLElement = document.documentElement,
): void {
  root.dataset.theme = theme;
}
