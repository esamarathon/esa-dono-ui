import { WEBHOOK_MESSAGE_TYPES, type WebhookMessageType } from '@dono/shared';
import type { TiltifyMessage } from './tiltifyPayload.js';
import crypto from 'crypto';
import type { Prisma } from '@prisma/client';
import type { readDonationAccountingTx } from '../poolAccounting.js';

type NativeAllocations = Awaited<ReturnType<typeof readDonationAccountingTx>>['allocations'];

/** A Destination's payload format (ADR-0009): our envelope, or bare Tiltify-v5 objects. */
export const PAYLOAD_FORMATS = ['NATIVE', 'TILTIFY'] as const;
export type PayloadFormat = (typeof PAYLOAD_FORMATS)[number];

/** The exchange a TILTIFY Destination publishes to when none is set (PRD-0002 §T2). */
export const TILTIFY_DEFAULT_EXCHANGE = 'tiltify';

export { WEBHOOK_MESSAGE_TYPES };
export type { WebhookMessageType };

export function isWebhookMessageType(value: unknown): value is WebhookMessageType {
  return (WEBHOOK_MESSAGE_TYPES as readonly unknown[]).includes(value);
}

export type WebhookPayloadDonationCreated = {
  id: string;
  type: 'donation.created';
  created_at: string;
  data: {
    donation_id: string;
    external_id: string;
    amount_cents: number;
    status: string;
    pledge_amount_cents: number | null;
    wallet_applied_cents: number;
    allocations: NativeAllocations;
    channel_id: string | null;
    event_id: string | null;
    donor_ref: string;
    /** Public display name, or null. Null while the donation is hidden from the overlay. */
    donor_name: string | null;
    /** Public comment, or null. Null while the donation is hidden from the overlay. */
    donor_comment: string | null;
    hidden_from_overlay: boolean;
  };
};
export type WebhookPayloadDonationUpdated = Omit<WebhookPayloadDonationCreated, 'type'> & {
  type: 'donation.updated';
};
/** A moderator hid a donation from the overlay, or showed it again (PRD-0002 §N2, §T5–T6). */
export type WebhookPayloadDonationVisibility = {
  id: string;
  type: 'donation.hidden' | 'donation.unhidden';
  created_at: string;
  data: {
    donation_id: string;
    external_id: string;
    channel_id: string | null;
    event_id: string | null;
    donor_ref: string;
    /** On `donation.unhidden` the public name and comment are sent again; null on `donation.hidden`. */
    donor_name: string | null;
    donor_comment: string | null;
  };
};

export type WebhookPayloadDonationModerated = {
  id: string;
  type: 'donation.moderated';
  created_at: string;
  data: {
    donation_id: string;
    external_id: string;
    donor_ref: string;
    moderated: boolean;
    moderated_at: string | null;
  };
};

export type WebhookPayloadIncentiveCreated = {
  id: string;
  type: 'incentive.created';
  created_at: string;
  data: {
    incentive_kind: 'REWARD' | 'POLL' | 'TARGET';
    incentive_id: string;
    /** The Event the incentive belongs to (ADR-0012). Never null. */
    event_id: string;
    /** The Channel the incentive belongs to, or null for a shared incentive of its Event. */
    channel_id: string | null;
    title: string;
    is_active: boolean;
  } & (
    | { incentive_kind: 'REWARD'; cost_cents: number }
    | { incentive_kind: 'POLL'; ends_at: string | null }
    | { incentive_kind: 'TARGET'; target_cents: number }
  );
};

export type WebhookPayloadIncentiveEnabled = {
  id: string;
  type: 'incentive.enabled';
  created_at: string;
  data: {
    incentive_kind: 'REWARD' | 'POLL' | 'TARGET';
    incentive_id: string;
    /** The Event the incentive belongs to (ADR-0012). Never null. */
    event_id: string;
    /** The Channel the incentive belongs to, or null for a shared incentive of its Event. */
    channel_id: string | null;
    title: string;
  };
};

export type WebhookPayloadIncentiveDisabled = {
  id: string;
  type: 'incentive.disabled';
  created_at: string;
  data: {
    incentive_kind: 'REWARD' | 'POLL' | 'TARGET';
    incentive_id: string;
    /** The Event the incentive belongs to (ADR-0012). Never null. */
    event_id: string;
    /** The Channel the incentive belongs to, or null for a shared incentive of its Event. */
    channel_id: string | null;
    title: string;
  };
};

export type WebhookPayloadIncentiveValueChanged = {
  id: string;
  type: 'incentive.value_changed';
  created_at: string;
  data:
    | {
        incentive_kind: 'REWARD';
        incentive_id: string;
        event_id: string;
        channel_id: string | null;
        title: string;
        changed_fields: string[];
        old_cost_cents: number;
        new_cost_cents: number;
      }
    | {
        incentive_kind: 'POLL';
        incentive_id: string;
        event_id: string;
        channel_id: string | null;
        title: string;
        changed_fields: string[];
        old_ends_at: string | null;
        new_ends_at: string | null;
      }
    | {
        incentive_kind: 'TARGET';
        incentive_id: string;
        event_id: string;
        channel_id: string | null;
        title: string;
        changed_fields: string[];
        old_target_cents: number;
        new_target_cents: number;
      };
};

export type WebhookPayload =
  | WebhookPayloadDonationCreated
  | WebhookPayloadDonationUpdated
  | WebhookPayloadDonationModerated
  | WebhookPayloadDonationVisibility
  | WebhookPayloadIncentiveCreated
  | WebhookPayloadIncentiveEnabled
  | WebhookPayloadIncentiveDisabled
  | WebhookPayloadIncentiveValueChanged;

export function signPayload(secret: string, timestamp: number, body: string): string {
  const sig = crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${sig}`;
}

/** A Prisma client or interactive-transaction client. Emits must use the caller's `tx`. */
export type WebhookTx = Prisma.TransactionClient;

/**
 * Queue one webhook message for every active Destination subscribed to
 * `messageType`, inside the caller's transaction (PRD-0002 §Q7): the delivery rows
 * and their per-Destination `seq` commit or roll back with the change that caused
 * them, so `seq` follows commit order.
 *
 * `build` produces the payload. If it throws, the rows are still written, as
 * FAILED with an empty payload and the error in `last_error`, instead of throwing
 * into (and rolling back) the caller's transaction (§Q2). Database errors do
 * propagate: they are part of the transaction.
 *
 * Returns the ids of the Destinations that received a row, so the caller can wake
 * them after commit. Prefer `withWebhooks()` from `./outbox.js`, which does that.
 */
export async function emitWebhookMessage(
  tx: WebhookTx,
  messageType: WebhookMessageType,
  build: () => WebhookPayload,
): Promise<string[]> {
  // NATIVE Destinations only: TILTIFY ones receive Tiltify-shaped messages
  // (emitTiltifyMessage) and ignore event_types (PRD-0002 §T3).
  const destinations = await tx.webhookDestination.findMany({
    where: { is_active: true, payload_format: 'NATIVE' satisfies PayloadFormat },
    select: { id: true, event_types: true },
  });
  const subscribed = destinations.filter((d) => {
    try {
      return (JSON.parse(d.event_types) as unknown[]).includes(messageType);
    } catch {
      return false;
    }
  });
  if (subscribed.length === 0) return [];

  let body = '';
  // The occurrence id (ADR-0013): one per message, shared by every Destination's
  // row and stable across retries. Never a payload's entity id.
  const messageId = crypto.randomUUID();
  let buildError: string | null = null;
  try {
    const payload = build();
    body = JSON.stringify(payload);
  } catch (err) {
    buildError = `payload build failed: ${(err as Error).message}`;
    console.error(`[webhooks] ${messageType} ${buildError}`);
  }

  for (const { id } of subscribed) {
    await enqueueDelivery(tx, id, {
      message_id: messageId,
      message_type: messageType,
      payload: body,
      status: buildError ? 'FAILED' : 'PENDING',
      last_error: buildError,
    });
  }
  return subscribed.map((d) => d.id);
}

/** Append one row to a Destination's queue with the next `seq` (ADR-0007). */
async function enqueueDelivery(
  tx: WebhookTx,
  destinationId: string,
  row: {
    message_id: string;
    message_type: string;
    payload: string;
    status: 'PENDING' | 'FAILED';
    last_error?: string | null;
    routing_key?: string;
  },
): Promise<void> {
  const { seq } = await tx.webhookDestinationSeq.upsert({
    where: { destination_id: destinationId },
    create: { destination_id: destinationId, seq: 1 },
    update: { seq: { increment: 1 } },
  });
  await tx.webhookDelivery.create({
    data: { destination_id: destinationId, seq, next_attempt_at: new Date(), ...row },
  });
}

/**
 * Queue one Tiltify-shaped message (PRD-0002 §T) for the given TILTIFY
 * Destinations, inside the caller's transaction. The routing key is per message
 * (`<slug>.donation`, `<slug>.fact.updated`), not the Destination's.
 */
export async function emitTiltifyMessage(
  tx: WebhookTx,
  destinationIds: string[],
  message: TiltifyMessage,
): Promise<void> {
  const messageId = crypto.randomUUID();
  const body = JSON.stringify(message.payload);
  for (const id of destinationIds) {
    await enqueueDelivery(tx, id, {
      message_id: messageId,
      message_type: message.messageType,
      routing_key: message.routingKey,
      payload: body,
      status: 'PENDING',
    });
  }
}

/** The Donation fields the native donation messages need. */
export interface DonationForPayload {
  id: string;
  /** The Donation's creation time, sent as the state statement's `created_at` (ADR-0013). */
  created_at: Date;
  external_id: string;
  amount_cents: number;
  channel_id: string | null;
  event_id: string | null;
  donor_id: string;
  donor_name: string | null;
  comment: string | null;
  hidden_from_overlay: boolean;
  status: string;
  pledge_amount_cents: number | null;
  wallet_applied_cents: number;
}

/**
 * `donation.created` (PRD-0002 §N2). Carries the public display name and comment,
 * never the donor's email. A donation already hidden from the overlay sends them as
 * null, so a moderator's decision holds downstream.
 */
export function buildDonationStateData(
  donation: DonationForPayload,
  allocations: NativeAllocations,
): WebhookPayloadDonationCreated['data'] {
  const hidden = donation.hidden_from_overlay;
  return {
    donation_id: donation.id,
    external_id: donation.external_id,
    amount_cents: donation.amount_cents,
    status: donation.status,
    pledge_amount_cents: donation.pledge_amount_cents,
    wallet_applied_cents: donation.wallet_applied_cents,
    allocations,
    channel_id: donation.channel_id,
    event_id: donation.event_id,
    donor_ref: donation.donor_id,
    donor_name: hidden ? null : donation.donor_name,
    donor_comment: hidden ? null : donation.comment,
    hidden_from_overlay: hidden,
  };
}

/**
 * A donation **state statement** (ADR-0013): `id` is the Donation's id and
 * `created_at` its creation time, so the same state always produces the same
 * body and a consumer upserts on `id` — in the queue and in a feed item alike.
 */
export function buildDonationCreatedPayload(
  donation: DonationForPayload,
  allocations: NativeAllocations = { reward: [], poll: [], target: [] },
): WebhookPayloadDonationCreated {
  return {
    id: donation.id,
    type: 'donation.created',
    created_at: donation.created_at.toISOString(),
    data: buildDonationStateData(donation, allocations),
  };
}

/**
 * The current state of a Donation as `donation.updated` — what the queue sends
 * after a change, and what a **feed item** carries (ADR-0013).
 */
export function buildDonationUpdatedPayload(
  donation: DonationForPayload,
  allocations: NativeAllocations = { reward: [], poll: [], target: [] },
): WebhookPayloadDonationUpdated {
  return {
    id: donation.id,
    type: 'donation.updated',
    created_at: donation.created_at.toISOString(),
    data: buildDonationStateData(donation, allocations),
  };
}

/** `donation.hidden` / `donation.unhidden`, from the donation AFTER the change. */
export function buildDonationVisibilityPayload(
  donation: DonationForPayload,
): WebhookPayloadDonationVisibility {
  const hidden = donation.hidden_from_overlay;
  return {
    id: crypto.randomUUID(),
    type: hidden ? 'donation.hidden' : 'donation.unhidden',
    created_at: new Date().toISOString(),
    data: {
      donation_id: donation.id,
      external_id: donation.external_id,
      channel_id: donation.channel_id,
      event_id: donation.event_id,
      donor_ref: donation.donor_id,
      donor_name: hidden ? null : donation.donor_name,
      donor_comment: hidden ? null : donation.comment,
    },
  };
}

export function buildDonationModeratedPayload(opts: {
  donationId: string;
  externalId: string;
  donorRef: string;
  moderated: boolean;
  moderatedAt: Date | null;
}): WebhookPayloadDonationModerated {
  return {
    id: crypto.randomUUID(),
    type: 'donation.moderated',
    created_at: new Date().toISOString(),
    data: {
      donation_id: opts.donationId,
      external_id: opts.externalId,
      donor_ref: opts.donorRef,
      moderated: opts.moderated,
      moderated_at: opts.moderatedAt?.toISOString() ?? null,
    },
  };
}

export function buildIncentiveCreatedPayload(opts: {
  incentiveKind: 'REWARD' | 'POLL' | 'TARGET';
  incentiveId: string;
  eventId: string;
  channelId: string | null;
  title: string;
  isActive: boolean;
  /** The incentive's creation time, sent as the statement's `created_at` (ADR-0013). */
  createdAt: Date;
  costCents?: number;
  endsAt?: Date | null;
  targetCents?: number;
}): WebhookPayloadIncentiveCreated {
  // A state statement: the entity's id and creation time (ADR-0013).
  const statement = {
    id: opts.incentiveId,
    type: 'incentive.created' as const,
    created_at: opts.createdAt.toISOString(),
  };
  const base = {
    incentive_kind: opts.incentiveKind,
    incentive_id: opts.incentiveId,
    event_id: opts.eventId,
    channel_id: opts.channelId,
    title: opts.title,
    is_active: opts.isActive,
  };
  if (opts.incentiveKind === 'REWARD') {
    return {
      ...statement,
      data: { ...base, incentive_kind: 'REWARD', cost_cents: opts.costCents ?? 0 },
    };
  }
  if (opts.incentiveKind === 'POLL') {
    return {
      ...statement,
      data: { ...base, incentive_kind: 'POLL', ends_at: opts.endsAt?.toISOString() ?? null },
    };
  }
  return {
    ...statement,
    data: { ...base, incentive_kind: 'TARGET', target_cents: opts.targetCents ?? 0 },
  };
}

export function buildIncentiveEnabledPayload(opts: {
  incentiveKind: 'REWARD' | 'POLL' | 'TARGET';
  incentiveId: string;
  eventId: string;
  channelId: string | null;
  title: string;
}): WebhookPayloadIncentiveEnabled {
  return {
    id: crypto.randomUUID(),
    type: 'incentive.enabled',
    created_at: new Date().toISOString(),
    data: {
      incentive_kind: opts.incentiveKind,
      incentive_id: opts.incentiveId,
      event_id: opts.eventId,
      channel_id: opts.channelId,
      title: opts.title,
    },
  };
}

export function buildIncentiveDisabledPayload(opts: {
  incentiveKind: 'REWARD' | 'POLL' | 'TARGET';
  incentiveId: string;
  eventId: string;
  channelId: string | null;
  title: string;
}): WebhookPayloadIncentiveDisabled {
  return {
    id: crypto.randomUUID(),
    type: 'incentive.disabled',
    created_at: new Date().toISOString(),
    data: {
      incentive_kind: opts.incentiveKind,
      incentive_id: opts.incentiveId,
      event_id: opts.eventId,
      channel_id: opts.channelId,
      title: opts.title,
    },
  };
}

export function buildIncentiveValueChangedPayload(opts: {
  incentiveKind: 'REWARD' | 'POLL' | 'TARGET';
  incentiveId: string;
  eventId: string;
  channelId: string | null;
  title: string;
  changedFields: string[];
  oldCostCents?: number;
  newCostCents?: number;
  oldEndsAt?: Date | null;
  newEndsAt?: Date | null;
  oldTargetCents?: number;
  newTargetCents?: number;
}): WebhookPayloadIncentiveValueChanged {
  if (opts.incentiveKind === 'REWARD') {
    return {
      id: crypto.randomUUID(),
      type: 'incentive.value_changed',
      created_at: new Date().toISOString(),
      data: {
        incentive_kind: 'REWARD' as const,
        incentive_id: opts.incentiveId,
        event_id: opts.eventId,
        channel_id: opts.channelId,
        title: opts.title,
        changed_fields: opts.changedFields,
        old_cost_cents: opts.oldCostCents ?? 0,
        new_cost_cents: opts.newCostCents ?? 0,
      },
    };
  }
  if (opts.incentiveKind === 'POLL') {
    return {
      id: crypto.randomUUID(),
      type: 'incentive.value_changed',
      created_at: new Date().toISOString(),
      data: {
        incentive_kind: 'POLL' as const,
        incentive_id: opts.incentiveId,
        event_id: opts.eventId,
        channel_id: opts.channelId,
        title: opts.title,
        changed_fields: opts.changedFields,
        old_ends_at: opts.oldEndsAt?.toISOString() ?? null,
        new_ends_at: opts.newEndsAt?.toISOString() ?? null,
      },
    };
  }
  return {
    id: crypto.randomUUID(),
    type: 'incentive.value_changed',
    created_at: new Date().toISOString(),
    data: {
      incentive_kind: 'TARGET' as const,
      incentive_id: opts.incentiveId,
      event_id: opts.eventId,
      channel_id: opts.channelId,
      title: opts.title,
      changed_fields: opts.changedFields,
      old_target_cents: opts.oldTargetCents ?? 0,
      new_target_cents: opts.newTargetCents ?? 0,
    },
  };
}
