import type { PrismaClient } from '@prisma/client';
import crypto from 'crypto';
import prisma from '../../lib/prisma.js';

/**
 * Stable default Event for provider-neutral fixtures. Historical SQLite
 * migrations insert it; an empty PostgreSQL baseline does not. Tests that use
 * this id call `ensureDefaultEvent` before creating dependent rows.
 */
export const DEFAULT_EVENT_ID = '00000000-0000-4000-8000-000000000001';

/** Historical cart fixture: POST /pledge no longer creates this shape. */
export async function createLegacyPledge(input: {
  email?: string;
  display_name?: string;
  comment?: string;
  channel_id: string;
  top_up_cents?: number;
  items: Array<{
    kind: string;
    target_id: string;
    amount_cents?: number;
    quantity?: number;
    poll_id?: string;
    data?: unknown;
  }>;
}) {
  let total = input.top_up_cents ?? 0;
  for (const item of input.items) {
    total +=
      item.kind === 'REWARD'
        ? (await prisma.reward.findUniqueOrThrow({ where: { id: item.target_id } })).cost_cents *
          (item.quantity ?? 1)
        : (item.amount_cents ?? 0);
  }
  return prisma.pendingPledge.create({
    data: {
      format: 'LEGACY',
      pledge_token: crypto.randomUUID(),
      expires_at: new Date(Date.now() + 7200000),
      donor_email: input.email,
      comment: input.comment,
      display_name: input.display_name,
      channel_id: input.channel_id,
      total_cents: total,
      top_up_cents: input.top_up_cents ?? 0,
      items: {
        create: input.items.map((item) => ({
          ...item,
          amount_cents: item.amount_cents ?? 0,
          data: item.data ? JSON.stringify(item.data) : null,
        })),
      },
    },
  });
}

/**
 * The default Event row is active so write paths accept money (#396); tests for
 * inactive- or ended-Event behavior create their own Event.
 */
export async function ensureDefaultEvent(prisma: PrismaClient) {
  return prisma.event.upsert({
    where: { id: DEFAULT_EVENT_ID },
    update: { is_active: true },
    create: {
      id: DEFAULT_EVENT_ID,
      name: 'Default Event',
      slug: 'default-event',
      is_active: true,
    },
  });
}

/**
 * Create a Channel with a unique name and slug on the default Event, so tests
 * that only care about a channel's identity do not collide on the unique
 * `slug` (or fail to satisfy the required `event_id`).
 */
export async function createTestChannel(
  prisma: PrismaClient,
  data: { name?: string; is_active?: boolean; event_id?: string; slug?: string } = {},
) {
  const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 8);
  if (!data.event_id) await ensureDefaultEvent(prisma);
  return prisma.channel.create({
    data: {
      name: data.name ?? `Test Channel ${suffix}`,
      slug: data.slug ?? `test-${suffix}`,
      event_id: data.event_id ?? DEFAULT_EVENT_ID,
      ...(data.is_active === undefined ? {} : { is_active: data.is_active }),
    },
  });
}

/**
 * A direct Wallet funding source scoped to a fresh active Channel of the Event
 * (ADR-0012), for tests that spend Wallet money without caring about the Channel.
 */
export async function createWalletSpend(
  prisma: PrismaClient,
  eventId?: string,
): Promise<{ mode: 'wallet'; channel_id: string }> {
  const channel = await createTestChannel(prisma, eventId ? { event_id: eventId } : {});
  return { mode: 'wallet', channel_id: channel.id };
}
