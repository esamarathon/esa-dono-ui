import type { Prisma } from '@prisma/client';
import { isAvailableOn, type FeatureFlagName } from '@dono/shared';
import prisma from '../lib/prisma.js';
import { httpError } from '../lib/httpError.js';
import { targetRemainingCents } from './spend.js';
import { isFeatureFlagEnabledTx } from './featureFlags.js';

/** Owns exactly the step past the Default target lists (#161). */
const AUTO_TARGET_FALLBACK = 'auto-target-fallback' satisfies FeatureFlagName;

export interface DefaultTargetOptions {
  /** Skip the Channel's own list, for the primary Channel's fallback lookup. */
  skipOwnList?: boolean;
  /** Targets a resolution run has already filled or declined. */
  exclude?: Iterable<string>;
}

/** A target takes money only while it is live, open and below its target (#201). */
function canReceive(target: {
  is_active: boolean;
  is_complete: boolean;
  current_cents: number;
  target_cents: number;
}) {
  return target.is_active && !target.is_complete && target.target_cents > target.current_cents;
}

/**
 * One live policy shared by fulfillment, Pool credit and the read-only donate
 * preview. Order: the Channel's Default target list, the primary Channel's list,
 * then the eligible target closest to completion (that last step only while
 * `auto-target-fallback` is on, #161). A full target is never returned, even when
 * its complete flag is stale (#201).
 */
export async function defaultTarget(
  tx: Prisma.TransactionClient,
  channelId: string,
  options: DefaultTargetOptions = {},
): Promise<string | null> {
  const skip = new Set(options.exclude ?? []);
  const channel = await tx.channel.findUniqueOrThrow({
    where: { id: channelId },
    include: { event: true },
  });
  for (const listChannel of new Set(
    [channelId, channel.event.primary_channel_id].filter((id): id is string => id !== null),
  )) {
    if (options.skipOwnList && listChannel === channelId) continue;
    const entries = await tx.channelDefaultTarget.findMany({
      where: { channel_id: listChannel },
      orderBy: { position: 'asc' },
      include: { target: true },
    });
    const entry = entries.find(
      ({ target }) => canReceive(target) && !skip.has(target.id) && isAvailableOn(target, channel),
    );
    if (entry) return entry.target_id;
  }
  // The Default target lists end here. The closest-to-completion step below is
  // exactly the `auto-target-fallback` flag's scope (#161): off, target-Pool money
  // past the lists stays Unused pool money for a moderator to assign. Every
  // caller walks this same resolver, so the fulfillment write, the preview
  // chain and the staff projections agree either way.
  if (!(await isFeatureFlagEnabledTx(tx, AUTO_TARGET_FALLBACK))) return null;
  for (const scope of [channelId, null]) {
    const targets = await tx.fundTarget.findMany({
      where: { channel_id: scope, event_id: channel.event_id, is_active: true, is_complete: false },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    });
    targets.sort((a, b) => a.target_cents - a.current_cents - (b.target_cents - b.current_cents));
    const target = targets.find((row) => canReceive(row) && !skip.has(row.id));
    if (target) return target.id;
  }
  return null;
}

export interface DefaultTargetChainEntry {
  id: string;
  title: string;
  remaining_cents: number;
}

/**
 * The next targets that would receive target-Pool money, in the resolver's order.
 * Fulfillment walks this same order until the money or the eligible targets run
 * out, so the preview and the write cannot disagree (#201).
 */
export async function defaultTargetChain(
  tx: Prisma.TransactionClient,
  channelId: string,
  max = 5,
): Promise<DefaultTargetChainEntry[]> {
  const chain: DefaultTargetChainEntry[] = [];
  const exclude = new Set<string>();
  while (chain.length < max) {
    const id = await defaultTarget(tx, channelId, { exclude });
    if (!id) break;
    const target = await tx.fundTarget.findUniqueOrThrow({ where: { id } });
    chain.push({
      id: target.id,
      title: target.title,
      remaining_cents: targetRemainingCents(target),
    });
    exclude.add(id);
  }
  return chain;
}

/** No reservation or mutation. Payment completion re-runs the same resolver. */
export async function defaultTargetPreview(channelId: string) {
  return prisma.$transaction(async (tx) => {
    const channel = await tx.channel.findUnique({ where: { id: channelId } });
    if (!channel?.is_active) throw httpError(404, 'Channel not found or inactive');
    const chain = await defaultTargetChain(tx, channelId);
    const target = chain[0] ? { id: chain[0].id, title: chain[0].title } : null;
    return { target, chain };
  });
}
