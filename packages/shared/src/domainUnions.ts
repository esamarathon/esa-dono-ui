/**
 * Domain unions consumed by both server and client. Defined once here so the
 * two sides cannot drift (#353).
 */

export type Role = 'USER' | 'MODERATOR' | 'ADMIN';

/** The Pools that hold unused money awaiting a moderator's assignment. */
export type UnusedCategory = 'poll' | 'target';

/** Webhook message types a Destination can subscribe to (the validation source). */
export const WEBHOOK_MESSAGE_TYPES = [
  'donation.created',
  'donation.updated',
  'donation.moderated',
  'donation.hidden',
  'donation.unhidden',
  'incentive.created',
  'incentive.enabled',
  'incentive.disabled',
  'incentive.value_changed',
] as const;

export type WebhookMessageType = (typeof WEBHOOK_MESSAGE_TYPES)[number];
