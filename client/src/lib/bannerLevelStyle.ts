import type { BroadcastLevel } from '@dono/shared';

// level → style map (#68) for the broadcast banner and its moderator preview,
// driven by the --banner-* tokens from index.css so both light/dark modes stay
// readable. `null`/undefined renders the original fixed style unchanged, so
// the banner remains non-breaking for existing broadcasts. Border values are
// whole `var()` values (not shorthands with var() inside): jsdom/cssstyle
// drops those silently, see BroadcastBanner.test.
const LEVEL_STYLES: Record<
  BroadcastLevel | 'default',
  { background: string; borderBottom: string; color: string; fontWeight?: number }
> = {
  default: {
    background: 'var(--banner-notice-bg)',
    borderBottom: 'var(--banner-notice-border)',
    color: 'var(--text)',
  },
  INFO: {
    background: 'var(--banner-info-bg)',
    borderBottom: 'var(--banner-info-border)',
    color: 'var(--text)',
  },
  WARNING: {
    background: 'var(--banner-warning-bg)',
    borderBottom: 'var(--banner-warning-border)',
    color: 'var(--text)',
    fontWeight: 600,
  },
  CRITICAL: {
    background: 'var(--banner-critical-bg)',
    borderBottom: 'var(--banner-critical-border)',
    color: 'var(--text)',
    fontWeight: 700,
  },
};

/** The banner style for a level; null/undefined is the default style. */
export function bannerLevelStyle(level: BroadcastLevel | null | undefined) {
  return LEVEL_STYLES[level ?? 'default'];
}
