import type { Donation } from '@prisma/client';
import prisma from '../../lib/prisma.js';
import { readDonationAccountingTx } from '../poolAccounting.js';
import { buildDonationUpdatedPayload } from './delivery.js';
import { buildTiltifyDonation } from './tiltifyPayload.js';

/**
 * The Donation feed (CONTEXT.md, issue #118): the read surface a consumer uses
 * for **catch-up** after missing webhook messages. Every item is a **state
 * statement** generated on read — never a queued message — and is byte-identical
 * to the body the queue sends for that same state (ADR-0013), so a consumer
 * upserts on `id` exactly as it does for a delivered message.
 *
 * The feed reads Donation, not WebhookDelivery, so the retention sweep does not
 * bound it. `position` walks the Donations by creation time: every item carries
 * the current state, so a repair is a re-read from a point before the suspected
 * loss.
 */

export type FeedFormat = 'native' | 'tiltify';

/** One feed item: the payload exactly as it is queued, plus its AMQP routing key. */
export interface FeedItem {
  routing_key: string | null;
  payload: Record<string, unknown>;
}

/** A keyset position on `(created_at, id)`, both ascending. */
export interface FeedCursor {
  c: string;
  i: string;
}

export interface FeedPage {
  items: FeedItem[];
  /** Always present: pass it back as `cursor` to continue from exactly here. */
  next_cursor: string;
  has_more: boolean;
}

export function encodeCursor(cursor: FeedCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

/** The position in `raw`, or null when it is not a cursor this endpoint issued. */
export function decodeCursor(raw: string): FeedCursor | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    const cursor = parsed as Partial<FeedCursor> | null;
    if (
      cursor &&
      typeof cursor.c === 'string' &&
      typeof cursor.i === 'string' &&
      !Number.isNaN(Date.parse(cursor.c))
    ) {
      return { c: new Date(cursor.c).toISOString(), i: cursor.i };
    }
  } catch {
    // Not JSON, or not this endpoint's cursor.
  }
  return null;
}

/** Tiltify item, or null when the donation has no Channel (PRD-0002 §E6). */
async function tiltifyItem(donationId: string): Promise<FeedItem | null> {
  const message = await buildTiltifyDonation(prisma, donationId);
  return message ? { routing_key: message.routingKey, payload: message.payload } : null;
}

async function nativeItem(donation: Donation): Promise<FeedItem> {
  const { allocations } = await readDonationAccountingTx(prisma, donation.id);
  return {
    routing_key: null,
    payload: { ...buildDonationUpdatedPayload(donation, allocations) },
  };
}

/**
 * One page of donations after `position`, oldest first. `has_more` says another
 * page is already waiting, so a consumer can drain a backlog at once instead of
 * discovering an empty page with a second request.
 */
export async function listDonationFeed(options: {
  position: FeedCursor;
  limit: number;
  format: FeedFormat;
}): Promise<FeedPage> {
  const { position, limit, format } = options;
  const at = new Date(position.c);
  const rows = await prisma.donation.findMany({
    where: {
      // The queue publishes a donation only once it has a Channel (PRD-0002 §E6).
      channel_id: { not: null },
      // Keyset, not offset: donations keep arriving while a caller pages.
      OR: [{ created_at: { gt: at } }, { created_at: at, id: { gt: position.i } }],
    },
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    take: limit + 1,
  });
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const items: FeedItem[] = [];
  for (const donation of page) {
    const item = format === 'tiltify' ? await tiltifyItem(donation.id) : await nativeItem(donation);
    if (item) items.push(item);
  }
  const last = page[page.length - 1];
  return {
    items,
    next_cursor: encodeCursor(last ? { c: last.created_at.toISOString(), i: last.id } : position),
    has_more: hasMore,
  };
}
