import type { Prisma } from '@prisma/client';
import prisma from '../lib/prisma.js';
import { httpError } from '../lib/httpError.js';
import { parsePatch, patchBool, patchInt, patchString, patchTextOrNull } from '../lib/patchBody.js';
import { incentiveEventId, keepEvent } from './incentiveLifecycle.js';

/**
 * Milestones (#499, CONTEXT.md, ADR-0014 Decision 9): a named amount on the Money
 * total of an Event (`channel_id` null) or of one Channel. Not an incentive: no
 * funding, no Pool, never selected by a donor. Reached is computed by readers from
 * the Money total; nothing is stored and no webhook message is emitted.
 *
 * Admin setup, writable until the Event ends and read-only after. The update is also
 * exposed to moderators (`/api/moderator/milestones/:id`, #536); create, list and
 * delete stay admin-only.
 */

type Tx = Prisma.TransactionClient;
const MAX_INT = 2147483647; // Prisma Int / SQLite connector representability.

/** Lists order by amount, then creation (duplicate amounts are allowed). */
export const MILESTONE_ORDER = [
  { amount_cents: 'asc' },
  { created_at: 'asc' },
] satisfies Prisma.MilestoneOrderByWithRelationInput[];

export interface MilestoneInput {
  title?: unknown;
  amount_cents?: unknown;
  is_active?: unknown;
  event_id?: unknown;
  channel_id?: unknown;
}

type MilestoneData = {
  title?: string;
  amount_cents?: number;
  is_active?: boolean;
  channel_id?: string | null;
};

function parse(input: MilestoneInput, required: boolean): MilestoneData {
  const data: MilestoneData = {};
  if (required || input.title !== undefined) {
    if (typeof input.title !== 'string' || !input.title.trim())
      throw httpError(400, 'title must not be empty');
    data.title = input.title.trim();
  }
  if (required || input.amount_cents !== undefined) {
    const amount = input.amount_cents;
    if (
      typeof amount !== 'number' ||
      !Number.isSafeInteger(amount) ||
      amount < 1 ||
      amount > MAX_INT
    )
      throw httpError(400, 'amount_cents must be a positive integer');
    data.amount_cents = amount;
  }
  if (input.is_active !== undefined) {
    if (typeof input.is_active !== 'boolean') throw httpError(400, 'is_active must be a boolean');
    data.is_active = input.is_active;
  }
  if (input.channel_id !== undefined) {
    if (input.channel_id !== null && typeof input.channel_id !== 'string')
      throw httpError(400, 'channel_id must identify a Channel or be null');
    data.channel_id = input.channel_id || null;
  }
  return data;
}

function eventIdInput(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw httpError(400, 'event_id must be a string');
  return value;
}

async function assertNotEnded(tx: Tx, eventId: string) {
  const event = await tx.event.findUnique({ where: { id: eventId }, select: { ended_at: true } });
  if (event?.ended_at) throw httpError(409, 'The Event has ended; its milestones are read-only');
}

async function existing(tx: Tx, id: string) {
  const row = await tx.milestone.findUnique({ where: { id } });
  if (!row) throw httpError(404, 'Milestone not found');
  return row;
}

export async function listMilestones() {
  return prisma.milestone.findMany({ orderBy: MILESTONE_ORDER });
}

/**
 * Active milestones of an active Event: the Event's own (`channelId` null) or one
 * Channel's own. An Event's milestones are never listed under its Channels.
 */
export async function listPublicMilestones(eventId: string, channelId: string | null) {
  return prisma.milestone.findMany({
    where: {
      event_id: eventId,
      channel_id: channelId,
      is_active: true,
      event: { is_active: true },
    },
    orderBy: MILESTONE_ORDER,
  });
}

export async function createMilestone(input: MilestoneInput) {
  const data = parse(input, true);
  return prisma.$transaction(async (tx) => {
    const event_id = await incentiveEventId(tx, {
      channel_id: data.channel_id ?? null,
      event_id: eventIdInput(input.event_id),
    });
    await assertNotEnded(tx, event_id);
    return tx.milestone.create({
      data: {
        title: data.title!,
        amount_cents: data.amount_cents!,
        is_active: data.is_active ?? true,
        channel_id: data.channel_id ?? null,
        event_id,
      },
    });
  });
}

/** Edit or deactivate (`is_active: false`). A milestone never moves to another Event. */
export async function updateMilestone(id: string, input: MilestoneInput) {
  const data = parse(input, false);
  return prisma.$transaction(async (tx) => {
    const prior = await existing(tx, id);
    await keepEvent(
      tx,
      { channel_id: data.channel_id, event_id: eventIdInput(input.event_id) },
      prior,
    );
    await assertNotEnded(tx, prior.event_id);
    return tx.milestone.update({ where: { id }, data });
  });
}

/**
 * PATCH (#549): partial edit — only the fields in the body change, so a body of
 * `{ "is_active": … }` cannot touch the title or amount. Unlike the PUT body,
 * unknown fields and an empty body are 400s (a typo must not silently do
 * nothing). Mounted for admins and moderators, like the update itself.
 */
export async function patchMilestone(id: string, body: unknown) {
  return updateMilestone(
    id,
    parsePatch<MilestoneInput>(body, {
      title: patchString,
      amount_cents: patchInt,
      is_active: patchBool,
      channel_id: patchTextOrNull,
      event_id: patchString,
    }),
  );
}

/** Hard delete: nothing references a milestone. */
export async function deleteMilestone(id: string) {
  await prisma.$transaction(async (tx) => {
    const prior = await existing(tx, id);
    await assertNotEnded(tx, prior.event_id);
    await tx.milestone.delete({ where: { id } });
  });
}
