/**
 * Feature flag name catalog (#353): every flag name the code consults and
 * whether `GET /api/feature-flags` exposes it. A new flag is private by
 * default; it becomes public only when deliberately marked here (a flag may
 * gate an admin-only path and must not be exposed at all).
 */
export const FEATURE_FLAG_VISIBILITY = {
  feedback: 'public',
  auctions: 'public',
  // The staff poll forms say when the site-wide switch overrides a poll's own
  // auto-approve setting, and the donor dialog must not promise an immediate
  // live option while it is off.
  'auto-approve-custom-entries': 'public',
  'seasonal-themes': 'public',
  'donation-acknowledgements': 'private',
  'auto-target-fallback': 'private',
  // The #585 flags gate donor-visible review rows and ride in the exact plan
  // comparison (the client and server both compute the automatic poll pick), so
  // the donate client must read all three.
  'auto-poll-pick': 'public',
  'auto-poll-pick-with-comment': 'public',
  'auto-target-pick-with-comment': 'public',
} as const;

export type FeatureFlagName = keyof typeof FEATURE_FLAG_VISIBILITY;

export type PublicFeatureFlagName = {
  [K in FeatureFlagName]: (typeof FEATURE_FLAG_VISIBILITY)[K] extends 'public' ? K : never;
}[FeatureFlagName];

export const FEATURE_FLAG_NAMES = Object.keys(FEATURE_FLAG_VISIBILITY) as FeatureFlagName[];

/** Public flags in a stable order (the response key order of `GET /api/feature-flags`). */
export const PUBLIC_FEATURE_FLAG_NAMES = [
  'auctions',
  'auto-approve-custom-entries',
  'auto-poll-pick',
  'auto-poll-pick-with-comment',
  'auto-target-pick-with-comment',
  'feedback',
  'seasonal-themes',
] as const satisfies readonly PublicFeatureFlagName[];
