import type { Prisma } from '@prisma/client';
import { targetEligibility, isAvailableOn } from '@dono/shared';
import prisma from '../lib/prisma.js';
import { httpError } from '../lib/httpError.js';
import { assertUsableSlug, availableSlugFrom } from '../lib/slugs.js';
import { activeEventWithPrimary } from './events.js';
import { defaultTarget } from './defaultTarget.js';
import { optionalScheduleSlug, optionalScheduleStreamId } from './schedule.js';

/** Live staff editor projection; uses the fulfillment resolver, never private donor data. */
export async function readStaffChannelsTx(tx: Prisma.TransactionClient) {
  const channels = await tx.channel.findMany({
    orderBy: { created_at: 'asc' },
    include: { default_targets: { orderBy: { position: 'asc' }, include: { target: true } } },
  });
  const target = async (id: string | null) =>
    id ? tx.fundTarget.findUnique({ where: { id }, select: { id: true, title: true } }) : null;
  return Promise.all(
    channels.map(async (channel) => ({
      ...channelResponse(channel),
      default_target: await target(await defaultTarget(tx, channel.id)),
      fallback_target: await target(await defaultTarget(tx, channel.id, { skipOwnList: true })),
      has_eligible_default: channel.default_targets.some(
        ({ target }) => targetEligibility(target, channel).ok,
      ),
    })),
  );
}

/**
 * Channel create / update / deactivate, shared by the admin and moderator routes.
 * Enforces the identity rules of PRD-0002 §S6-§S8 (ADR-0008).
 */

export interface ChannelInput {
  /** Create only: a fixed id, e.g. so a reseeded demo keeps its Channel ids. */
  id?: unknown;
  name?: unknown;
  slug?: unknown;
  event_id?: unknown;
  is_active?: unknown;
  /** Crew Corner event slug for the donor-site schedule strip (#286). Empty clears. */
  schedule_slug?: unknown;
  /** Optional Crew Corner stream id for the donor-site schedule strip (#286). Empty clears. */
  schedule_stream_id?: unknown;
  /** Update only: ordered target ids (own or shared), including ineligible entries. */
  default_targets?: unknown;
}

/** Public identity projection; never traverses donors or allocation actors. */
export function channelResponse<T extends { default_targets: { target_id: string }[] }>(
  channel: T,
) {
  return { ...channel, default_targets: channel.default_targets.map((entry) => entry.target_id) };
}

/** Map a Prisma unique-constraint error to a 409 (the slug check can race with another writer). */
function uniqueConflict(e: unknown): Error | null {
  const err = e as { code?: string; meta?: { target?: unknown } };
  if (err.code !== 'P2002') return null;
  const target = JSON.stringify(err.meta?.target ?? '');
  if (target.includes('slug'))
    return httpError(409, 'slug is already used by another event or channel');
  if (target.includes('name')) return httpError(409, 'Channel name already exists');
  return null;
}

/** Lowercase only, so one id cannot be stored in two spellings. */
function optionalUuid(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
  ) {
    throw httpError(400, 'id must be a lowercase UUID');
  }
  return value;
}

/** `is_active` must be a boolean when given: a truthy string must not bypass the primary-channel rule. */
function optionalBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw httpError(400, `${field} must be true or false`);
  return value;
}

/**
 * The Event a new Channel or shared incentive joins: `event_id` if given, else
 * the only Event that exists. There is always at least one (the migration
 * creates a default Event), so this fallback keeps single-Event callers working.
 */
export async function resolveEventId(
  tx: Prisma.TransactionClient,
  eventId: unknown,
): Promise<string> {
  if (eventId !== undefined && eventId !== null && eventId !== '') {
    if (typeof eventId !== 'string') throw httpError(400, 'event_id must be a string');
    const event = await tx.event.findUnique({ where: { id: eventId }, select: { id: true } });
    if (!event) throw httpError(400, 'event_id does not match an event');
    return event.id;
  }
  const events = await tx.event.findMany({ select: { id: true }, take: 2 });
  if (events.length !== 1)
    throw httpError(400, 'event_id is required unless exactly one event exists');
  return events[0]!.id;
}

/** Create a Channel. `slug` defaults to one derived from `name`. */
export async function createChannel(input: ChannelInput) {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) throw httpError(400, 'name is required');
  const isActive = optionalBoolean(input.is_active, 'is_active');
  const id = optionalUuid(input.id);
  try {
    return await prisma.$transaction(async (tx) => {
      if (id && (await tx.channel.findUnique({ where: { id }, select: { id: true } }))) {
        throw httpError(409, 'Channel id already exists');
      }
      const event_id = await resolveEventId(tx, input.event_id);
      const schedule_slug = optionalScheduleSlug(input.schedule_slug) ?? null;
      const schedule_stream_id = optionalScheduleStreamId(input.schedule_stream_id) ?? null;
      const slug =
        input.slug === undefined || input.slug === ''
          ? await availableSlugFrom(tx, name, 'channel')
          : await assertUsableSlug(tx, input.slug);
      return tx.channel.create({
        data: {
          id,
          name,
          slug,
          event_id,
          is_active: isActive ?? true,
          schedule_slug,
          schedule_stream_id,
        },
      });
    });
  } catch (e) {
    throw uniqueConflict(e) ?? e;
  }
}

/**
 * Update a Channel. A slug cannot change while the Channel is active, and the
 * primary Channel of an active Event cannot be deactivated or moved to another
 * Event.
 */
export async function updateChannel(id: string, input: ChannelInput) {
  const isActive = optionalBoolean(input.is_active, 'is_active');
  const eventId = input.event_id === '' || input.event_id === null ? undefined : input.event_id;
  try {
    return await prisma.$transaction(async (tx) => {
      const current = await tx.channel.findUnique({ where: { id } });
      if (!current) throw httpError(404, 'Channel not found');
      const data: Prisma.ChannelUncheckedUpdateInput = {};

      if (input.name !== undefined) {
        const name = typeof input.name === 'string' ? input.name.trim() : '';
        if (!name) throw httpError(400, 'name must not be empty');
        data.name = name;
      }
      if (input.slug !== undefined && input.slug !== current.slug) {
        if (current.is_active) {
          throw httpError(
            409,
            'Deactivate the channel before changing its slug: overlays and links use it',
          );
        }
        data.slug = await assertUsableSlug(tx, input.slug, { channelId: id });
      }
      const movingEvent = eventId !== undefined && eventId !== current.event_id;
      const deactivating = isActive === false && current.is_active;
      if (movingEvent || deactivating) {
        const primaryOf = await activeEventWithPrimary(tx, id);
        if (primaryOf) {
          throw httpError(
            409,
            `This is the primary channel of the active event "${primaryOf.name}". Choose another primary channel first.`,
          );
        }
      }
      if (movingEvent) {
        // ADR-0012: an incentive never moves to another Event, so neither may its Channel.
        const where = { channel_id: id };
        const owned =
          (await tx.reward.count({ where })) +
          (await tx.poll.count({ where })) +
          (await tx.fundTarget.count({ where })) +
          (await tx.auction.count({ where }));
        if (owned)
          throw httpError(
            409,
            'This channel has incentives. Incentives cannot move to another event, so the channel cannot either.',
          );
        // The Channel_keeps_event_with_incentives trigger also covers milestones.
        if (await tx.milestone.count({ where }))
          throw httpError(
            409,
            'This channel has milestones. Milestones cannot move to another event, so the channel cannot either.',
          );
        data.event_id = await resolveEventId(tx, eventId);
      }
      if (isActive !== undefined) data.is_active = isActive;
      if (input.schedule_slug !== undefined) {
        data.schedule_slug = optionalScheduleSlug(input.schedule_slug);
      }
      if (input.schedule_stream_id !== undefined) {
        data.schedule_stream_id = optionalScheduleStreamId(input.schedule_stream_id);
      }

      if (input.default_targets !== undefined) {
        const ids = input.default_targets;
        if (
          !Array.isArray(ids) ||
          ids.some((targetId) => typeof targetId !== 'string') ||
          new Set(ids).size !== ids.length
        ) {
          throw httpError(400, 'default_targets must be an ordered list of unique target ids');
        }
        const scope = { id, event_id: (data.event_id as string | undefined) ?? current.event_id };
        for (const targetId of ids) {
          const target = await tx.fundTarget.findUnique({ where: { id: targetId } });
          if (!target || !isAvailableOn(target, scope)) {
            throw httpError(
              400,
              'Default targets must belong to this Channel or be shared in its event',
            );
          }
        }
        await tx.channelDefaultTarget.deleteMany({ where: { channel_id: id } });
        await tx.channelDefaultTarget.createMany({
          data: ids.map((targetId, position) => ({
            channel_id: id,
            target_id: targetId,
            position,
          })),
        });
      }
      return channelResponse(
        await tx.channel.update({
          where: { id },
          data,
          include: { default_targets: { orderBy: { position: 'asc' } } },
        }),
      );
    });
  } catch (e) {
    throw uniqueConflict(e) ?? e;
  }
}

/** Soft-delete (deactivate): channels are referenced by incentives, donations and pledges. */
export function deactivateChannel(id: string) {
  return updateChannel(id, { is_active: false });
}
