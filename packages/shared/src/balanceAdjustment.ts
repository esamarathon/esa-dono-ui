import type { DonationReversalStatus } from './donationStatus.js';

/**
 * Canonical `BalanceAdjustment.type` values (#360). The column is a String
 * because SQLite has no enums (schema.prisma). `REFUND` is the legacy Wallet
 * refund type; new donation refunds write `WALLET_REFUND`.
 */
export const BALANCE_ADJUSTMENT_TYPES = [
  'REFUND',
  'FREEZE_ZERO',
  'MANUAL',
  'CHARGEBACK',
  'WALLET_REFUND',
  'FAILED_PAYMENT_REFUND',
] as const;

export type BalanceAdjustmentType = (typeof BALANCE_ADJUSTMENT_TYPES)[number];

/** Types an admin may set by hand (`POST /admin/donors/:id/adjust-balance`). */
export const ADMIN_ADJUSTMENT_TYPES = [
  'REFUND',
  'FREEZE_ZERO',
  'MANUAL',
  'CHARGEBACK',
] as const satisfies readonly BalanceAdjustmentType[];

/** Adjustment type written when a staff reversal sets a terminal donation status. */
export const REVERSAL_ADJUSTMENT_TYPES = {
  REFUNDED: 'WALLET_REFUND',
  CHARGEBACK: 'CHARGEBACK',
} as const satisfies Record<DonationReversalStatus, BalanceAdjustmentType>;
