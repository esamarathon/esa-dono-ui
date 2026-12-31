import type { Prisma } from '@prisma/client';
import type { FeatureFlagName } from '@dono/shared';
import prisma from '../lib/prisma.js';

/**
 * Every feature flag the code consults, with its seeded description and
 * default state. A missing row reads as disabled, so rows exist purely for
 * visibility in the admin UI (`/admin/feature-flags`). Keep this list in sync
 * with `docs/admin-event-setup.md` § Feature flags and the
 * `isFeatureFlagEnabled()` call sites.
 */
export const DEFAULT_FEATURE_FLAGS: ReadonlyArray<{
  name: FeatureFlagName;
  description: string;
}> = [
  {
    name: 'feedback',
    description:
      'Floating widget letting visitors send a screenshot + free-text message to the team via Discord.',
  },
  {
    name: 'auctions',
    description:
      'Silent auctions: donor bidding, closing items and winner payment. Not part of the three pledge Pools.',
  },
  {
    name: 'seasonal-themes',
    description:
      'Winter/Summer seasonal theme overlay on top of the light/dark mode. Visitors can opt out locally; disabling this flag turns seasonal theming off site-wide.',
  },
  {
    name: 'donation-acknowledgements',
    description:
      'Brief donation acknowledgements in the donor-site schedule strip (name and amount, or a burst count). The schedule itself is not gated.',
  },
  {
    name: 'auto-target-fallback',
    description:
      'Automatic target fallback past the Default target lists: target-Pool money continues to the eligible target closest to completion, own Channel targets first, then shared targets. Off leaves that money Unused pool money for a moderator to assign.',
  },
  {
    name: 'auto-poll-pick',
    description:
      'Automatic poll pick for donations without a comment and without a poll selection: enough poll money to tie the leading option goes to the ACTIVE option with the fewest votes on the open poll ending soonest (own Stream or shared; polls without an end time are never picked). Off leaves that money Unused pool money for a moderator to assign.',
  },
  {
    name: 'auto-poll-pick-with-comment',
    description:
      'The automatic poll pick also runs when the donation has a comment. Does nothing unless auto-poll-pick is on. While on, moderators cannot move that automatic money on a commented donation; an admin reversal gives the donor Pool credit, not Unused pool money. Off: a comment turns the poll pick off.',
  },
  {
    name: 'auto-target-pick-with-comment',
    description:
      'Default target money is assigned even when the donation has a comment. While on, moderators cannot move that automatic money on a commented donation; an admin reversal gives the donor Pool credit, not Unused pool money. Off: a comment leaves the target money Unused pool money for a moderator to assign (the live behaviour change introduced with #585).',
  },
  {
    name: 'auto-approve-custom-entries',
    description:
      "Automatic approval of funded custom poll options (write-ins) at pledge time, subject to the poll's own \"auto-approve write-ins\" setting. Off sends every write-in to moderator review, whatever the poll setting says; a rejected write-in's money becomes credit for other polls. Turning it back on restores each poll's own setting.",
  },
];

/**
 * Initial state for a flag row being installed fresh, read from the
 * environment: `SEED_FLAG_<NAME>` with the flag name's hyphens as underscores
 * (e.g. `SEED_FLAG_DONATION_ACKNOWLEDGEMENTS=on`). Accepted values: `on`,
 * `off`, `true`, `false`, `1`, `0`; anything else warns and reads as `off`.
 * Unset reads as `off`. Only consulted when the row does not exist yet — an
 * operator's toggle always survives re-seeding — so environments that wipe
 * their database nightly (staging) state the flags they want on here.
 */
export function seededFlagInitialState(name: string): boolean {
  const envName = `SEED_FLAG_${name.replaceAll('-', '_').toUpperCase()}`;
  const value = process.env[envName]?.trim().toLowerCase();
  if (value === undefined || value === '') return false;
  if (value === 'on' || value === 'true' || value === '1') return true;
  if (value === 'off' || value === 'false' || value === '0') return false;
  console.warn(
    `⚠️  ${envName}="${process.env[envName]}" is not on/off/true/false/1/0 — installing "${name}" disabled.`,
  );
  return false;
}

/**
 * Install the default feature flags (called from the seed). Idempotent: a
 * missing flag is created with its `SEED_FLAG_*` initial state (disabled when
 * unset); an existing flag only has its description refreshed, never
 * `is_enabled`, so an operator's toggle survives re-seeding.
 */
export async function ensureDefaultFeatureFlags(
  flags: ReadonlyArray<{ name: string; description: string }> = DEFAULT_FEATURE_FLAGS,
): Promise<void> {
  for (const flag of flags) {
    await prisma.featureFlag.upsert({
      where: { name: flag.name },
      update: { description: flag.description },
      create: {
        name: flag.name,
        description: flag.description,
        is_enabled: seededFlagInitialState(flag.name),
      },
    });
  }
  invalidateFlagCache();
}

// Cache feature flags in-memory with a TTL for performance
let cachedFlags: Record<string, boolean> = {};
let cacheExpiry = 0;
const CACHE_TTL_MS = 60 * 1000; // 1 minute

async function getCachedFlags(): Promise<Record<string, boolean>> {
  const now = Date.now();
  if (now < cacheExpiry && Object.keys(cachedFlags).length > 0) {
    return cachedFlags;
  }

  const flags = await prisma.featureFlag.findMany();
  cachedFlags = Object.fromEntries(flags.map((f) => [f.name, f.is_enabled]));
  cacheExpiry = now + CACHE_TTL_MS;
  return cachedFlags;
}

/**
 * Check if a feature flag is enabled.
 * Returns false if the flag does not exist.
 */
export async function isFeatureFlagEnabled(name: string): Promise<boolean> {
  const flags = await getCachedFlags();
  return flags[name] ?? false;
}

/**
 * `isFeatureFlagEnabled` for callers inside a Prisma transaction. The cached
 * global read cannot run there: a global query inside a SQLite transaction
 * waits for itself (`connection_limit=1`, ADR-0007). Reads the row through
 * the caller's `tx` instead — same semantics, a missing row reads as disabled.
 */
export async function isFeatureFlagEnabledTx(
  tx: Prisma.TransactionClient,
  name: string,
): Promise<boolean> {
  const flag = await tx.featureFlag.findUnique({ where: { name } });
  return flag?.is_enabled ?? false;
}

/**
 * Get all feature flags.
 */
export async function getAllFeatureFlags(): Promise<Record<string, boolean>> {
  return getCachedFlags();
}

/**
 * Invalidate the cache (called after mutations).
 */
export function invalidateFlagCache(): void {
  cacheExpiry = 0;
}
