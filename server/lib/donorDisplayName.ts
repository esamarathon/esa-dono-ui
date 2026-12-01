import type { Prisma } from '@prisma/client';

/**
 * The donor's display name: the self-reported `donor_name` of their most
 * recent donation. Donor has no name field (#57), and `RewardClaim` has no
 * link to its donation (unlinked claims fall back here), so "the newest
 * donation's name" is the best available value.
 *
 * Display names only — this must never select `donor.email` (invariant at the
 * top of server/routes/moderator.ts; guarded by moderator-donor-email.test.ts).
 */
export const LATEST_DONOR_NAME_SELECT = {
  donations: {
    orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
    take: 1,
    select: { donor_name: true },
  },
} satisfies Prisma.DonorSelect;

/** Row shape produced by selecting `LATEST_DONOR_NAME_SELECT` on a donor. */
export type LatestDonorNameDonor = { donations: { donor_name: string | null }[] };

/** Newest donation's `donor_name`, or null when the donor has no donation. */
export function latestDonorName(donor: LatestDonorNameDonor): string | null {
  return donor.donations[0]?.donor_name ?? null;
}
