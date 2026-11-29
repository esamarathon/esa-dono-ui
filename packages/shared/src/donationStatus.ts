/**
 * Canonical donation statuses (#106). `Donation.status` is a String because
 * SQLite has no enums (schema.prisma); this module is the single source of
 * truth for the values on the server and the client.
 */
export const DONATION_STATUSES = ['PENDING', 'COMPLETED', 'REFUNDED', 'CHARGEBACK'] as const;

export type DonationStatus = (typeof DONATION_STATUSES)[number];
