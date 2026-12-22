/**
 * Feature flag name catalog (#353): every flag name the code consults and
 * whether `GET /api/feature-flags` exposes it. A new flag is private by
 * default; it becomes public only when deliberately marked here (a flag may
 * gate an admin-only path and must not be exposed at all).
 */
export const FEATURE_FLAG_VISIBILITY = {
  feedback: 'public',
  auctions: 'public',
  'seasonal-themes': 'public',
  'donation-acknowledgements': 'private',
  'auto-target-fallback': 'private',
  'event-total': 'public',
} as const;

export type FeatureFlagName = keyof typeof FEATURE_FLAG_VISIBILITY;

export type PublicFeatureFlagName = {
  [K in FeatureFlagName]: (typeof FEATURE_FLAG_VISIBILITY)[K] extends 'public' ? K : never;
}[FeatureFlagName];

export const FEATURE_FLAG_NAMES = Object.keys(FEATURE_FLAG_VISIBILITY) as FeatureFlagName[];

/** Public flags in a stable order (the response key order of `GET /api/feature-flags`). */
export const PUBLIC_FEATURE_FLAG_NAMES = [
  'auctions',
  'event-total',
  'feedback',
  'seasonal-themes',
] as const satisfies readonly PublicFeatureFlagName[];
