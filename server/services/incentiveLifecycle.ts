import type { Prisma } from '@prisma/client';
import { httpError } from '../lib/httpError.js';
import { deleteUploadByUrl } from '../lib/uploads.js';
import { resolveEventId } from './channels.js';
import { refundTargetContributions, refundPollOptionVotes } from './incentiveReversal.js';
import { withWebhooks, type EmitWebhook } from './webhooks/outbox.js';
import {
  buildIncentiveCreatedPayload,
  buildIncentiveEnabledPayload,
  buildIncentiveDisabledPayload,
  buildIncentiveValueChangedPayload,
} from './webhooks/delivery.js';

type IncentiveKind = 'REWARD' | 'POLL' | 'TARGET';

type Tx = Prisma.TransactionClient;
const MAX_INT = 2147483647; // Prisma Int / SQLite connector representability, not a policy limit.
function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim())
    throw httpError(400, `${field} must not be empty`);
  return value.trim();
}
function integer(value: unknown, field: string, minimum: number) {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > MAX_INT
  )
    throw httpError(
      400,
      `${field} must be representable integer cents/units of at least ${minimum}`,
    );
}
type Identity = { title?: string; channel_id?: string | null; event_id?: string };

/** The Event of `channel_id`, or null for a shared incentive; 400 for an unknown Channel. */
async function channelEvent(tx: Tx, channelId: string | null | undefined) {
  if (channelId === undefined || channelId === null) return null;
  const channel =
    typeof channelId === 'string'
      ? await tx.channel.findUnique({ where: { id: channelId }, select: { event_id: true } })
      : null;
  if (!channel) throw httpError(400, 'channel_id must identify a Channel or be null');
  return channel.event_id;
}

const EVENT_MISMATCH = 'event_id must be the Event of channel_id';
const EVENT_FIXED = 'An incentive cannot move to another Event. Copy it instead.';

/**
 * ADR-0012: every incentive belongs to exactly one Event. A Channel incentive
 * takes its Channel's Event; a shared incentive takes `event_id`, or the only
 * Event when exactly one exists.
 */
async function validateIdentity(tx: Tx, data: Identity, required = false) {
  if (required || data.title !== undefined) data.title = text(data.title, 'title');
  return channelEvent(tx, data.channel_id);
}

/** Create: validate identity and return the owning Event. */
async function createIdentity(tx: Tx, data: Identity): Promise<string> {
  await validateIdentity(tx, data, true);
  return incentiveEventId(tx, data);
}

/** An update keeps the Event; a new Channel must belong to it. */
export async function keepEvent(tx: Tx, data: Identity, prior: { event_id: string }) {
  if (data.event_id !== undefined && data.event_id !== prior.event_id)
    throw httpError(400, EVENT_FIXED);
  const fromChannel = await channelEvent(tx, data.channel_id);
  if (fromChannel !== null && fromChannel !== prior.event_id) throw httpError(400, EVENT_FIXED);
  delete data.event_id;
}

/** Auctions are written outside this module; they follow the same create rule. */
export async function incentiveEventId(
  tx: Tx,
  input: { channel_id?: string | null; event_id?: string },
) {
  const fromChannel = await channelEvent(tx, input.channel_id);
  if (fromChannel === null) return resolveEventId(tx, input.event_id);
  if (input.event_id !== undefined && input.event_id !== fromChannel)
    throw httpError(400, EVENT_MISMATCH);
  return fromChannel;
}
async function protectMove(tx: Tx, kind: IncentiveKind, id: string) {
  protectHistory(
    kind === 'REWARD'
      ? await tx.rewardClaim.count({ where: { reward_id: id } })
      : kind === 'POLL'
        ? await tx.pollVote.count({
            where: { OR: [{ poll_id: id }, { poll_option: { poll_id: id } }] },
          })
        : await tx.fundContribution.count({ where: { target_id: id } }),
  );
}
function validateReward(data: Partial<RewardData>, required = false) {
  if (required || data.cost_cents !== undefined) integer(data.cost_cents, 'cost_cents', 1);
  if (data.quantity_total !== undefined && data.quantity_total !== null)
    integer(data.quantity_total, 'quantity_total', 0);
  if (data.option_sets !== undefined) data.option_sets = normalizeOptionSets(data.option_sets);
  // Quantity caps (#67): nullable means uncapped; a cap is at least one unit.
  if (data.max_per_donation !== undefined && data.max_per_donation !== null)
    integer(data.max_per_donation, 'max_per_donation', 1);
  if (data.max_per_account !== undefined && data.max_per_account !== null)
    integer(data.max_per_account, 'max_per_account', 1);
}

/**
 * Option sets arrive as [{ name, values }] (a JSON string is tolerated) and are
 * stored as the JSON string — SQLite has no JSON column (#67).
 */
function normalizeOptionSets(value: unknown): string | null {
  if (value == null) return null;
  let sets = value;
  if (typeof sets === 'string') {
    try {
      sets = JSON.parse(sets);
    } catch {
      throw httpError(400, 'option_sets must be an array of option sets');
    }
  }
  if (!Array.isArray(sets) || !sets.length)
    throw httpError(400, 'option_sets must be an array of option sets');
  const seen = new Set<string>();
  const normalized = sets.map((set: { name?: unknown; values?: unknown }) => {
    const name = set?.name;
    const values = set?.values;
    if (
      typeof name !== 'string' ||
      !name ||
      seen.has(name) ||
      !Array.isArray(values) ||
      !values.length ||
      values.some((v) => typeof v !== 'string' || !v)
    )
      throw httpError(400, 'Each option set needs a unique name and non-empty values');
    seen.add(name);
    return { name, values: values as string[] };
  });
  return JSON.stringify(normalized);
}
function noManualCompletion(data: { is_complete?: unknown }) {
  if (data.is_complete !== undefined)
    throw httpError(400, 'Target completion is derived. Deactivate the target to close it early.');
}

function protectHistory(count: number) {
  if (count > 0) throw httpError(409, 'This has allocation history. Deactivate it instead.');
}

/** Remove setup mistakes only: reversed rows are still allocation history. */
export async function removeIncentive(kind: IncentiveKind | 'POLL_OPTION', id: string) {
  const images = await withWebhooks(async (tx) => {
    switch (kind) {
      case 'REWARD': {
        const prior = await tx.reward.findUnique({ where: { id } });
        if (!prior) throw httpError(404, 'Reward not found');
        protectHistory(await tx.rewardClaim.count({ where: { reward_id: id } }));
        await tx.reward.delete({ where: { id } });
        return [prior.image_url];
      }
      case 'POLL': {
        if (!(await tx.poll.findUnique({ where: { id } }))) throw httpError(404, 'Poll not found');
        protectHistory(
          await tx.pollVote.count({
            where: {
              OR: [{ poll_id: id }, { poll_option: { poll_id: id } }],
            },
          }),
        );
        // Options cascade with the poll; their images must not be orphaned.
        const optionImages = (
          await tx.pollOption.findMany({ where: { poll_id: id }, select: { image_url: true } })
        ).map((option) => option.image_url);
        await tx.poll.delete({ where: { id } });
        return optionImages;
      }
      case 'POLL_OPTION': {
        const prior = await tx.pollOption.findUnique({ where: { id } });
        if (!prior) throw httpError(404, 'Poll option not found');
        protectHistory(await tx.pollVote.count({ where: { poll_option_id: id } }));
        await tx.pollOption.delete({ where: { id } });
        return [prior.image_url];
      }
      case 'TARGET': {
        if (!(await tx.fundTarget.findUnique({ where: { id } })))
          throw httpError(404, 'Target not found');
        protectHistory(await tx.fundContribution.count({ where: { target_id: id } }));
        if (await tx.channelDefaultTarget.count({ where: { target_id: id } }))
          throw httpError(
            409,
            'Remove this target from its Default target lists before deleting it.',
          );
        await tx.fundTarget.delete({ where: { id } });
        return [];
      }
    }
  });
  // Filesystem changes cannot roll back with SQLite. Clean up only after commit.
  await Promise.all(images.map((image) => deleteUploadByUrl(image)));
}
/** Admin-only at the router: preserve the existing soft-delete and refund response. */
export async function reverseAndDeactivate(
  kind: 'TARGET' | 'POLL_OPTION',
  id: string,
  actor: string,
) {
  return withWebhooks(async (tx, emit, publisher) => {
    if (kind === 'POLL_OPTION') {
      const refund = await refundPollOptionVotes(tx, id, actor, publisher);
      await tx.pollOption.update({ where: { id }, data: { status: 'REJECTED' } });
      return refund;
    }
    const prior = await tx.fundTarget.findUnique({ where: { id } });
    if (!prior) throw httpError(404, 'Target not found');
    const refund = await refundTargetContributions(tx, id, actor, publisher);
    const updated = await tx.fundTarget.update({ where: { id }, data: { is_active: false } });
    await publishActivation(emit, 'TARGET', prior, updated);
    return refund;
  });
}

/** Create inputs may omit `event_id`; the lifecycle resolves it. */
type CreateInput<T extends { event_id: string }> = Omit<T, 'event_id'> & { event_id?: string };

type IncentiveRow = {
  id: string;
  title: string;
  channel_id: string | null;
  event_id: string;
  is_active: boolean;
};

function identity(kind: IncentiveKind, row: IncentiveRow) {
  return {
    incentiveKind: kind,
    incentiveId: row.id,
    eventId: row.event_id,
    channelId: row.channel_id,
    title: row.title,
  };
}

async function publishActivation(
  emit: EmitWebhook,
  kind: IncentiveKind,
  prior: IncentiveRow,
  updated: IncentiveRow,
) {
  if (prior.is_active === updated.is_active) return;
  if (updated.is_active) {
    await emit('incentive.enabled', () => buildIncentiveEnabledPayload(identity(kind, updated)));
  } else {
    await emit('incentive.disabled', () => buildIncentiveDisabledPayload(identity(kind, updated)));
  }
}

export type PollData = Pick<
  Prisma.PollUncheckedCreateInput,
  | 'title'
  | 'description'
  | 'external_id'
  | 'is_active'
  | 'ends_at'
  | 'allow_custom_entries'
  | 'max_entry_chars'
  | 'auto_approve'
  | 'channel_id'
  | 'event_id'
>;

export async function createPoll(
  input: CreateInput<PollData> & Pick<Prisma.PollUncheckedCreateInput, 'options'>,
) {
  return withWebhooks(async (tx, emit) => {
    const data = { ...input };
    const event_id = await createIdentity(tx, data);
    if (data.options?.create) {
      const options = Array.isArray(data.options.create)
        ? data.options.create
        : [data.options.create];
      data.options = {
        ...data.options,
        create: options.map((option) => ({ ...option, label: text(option.label, 'label') })),
      };
    }
    const created = await tx.poll.create({
      data: { ...data, event_id },
      include: { options: true },
    });
    await emit('incentive.created', () =>
      buildIncentiveCreatedPayload({
        ...identity('POLL', created),
        isActive: created.is_active,
        createdAt: created.created_at,
        endsAt: created.ends_at,
      }),
    );
    return created;
  });
}

export async function updatePoll(id: string, data: Partial<PollData>) {
  return withWebhooks(async (tx, emit) => {
    data = { ...data };
    await validateIdentity(tx, data);
    const prior = await tx.poll.findUnique({ where: { id } });
    if (!prior) throw httpError(404, 'Poll not found');
    await keepEvent(tx, data, prior);
    if (data.channel_id !== undefined && data.channel_id !== prior.channel_id)
      await protectMove(tx, 'POLL', id);
    const updated = await tx.poll.update({ where: { id }, data, include: { options: true } });
    await publishActivation(emit, 'POLL', prior, updated);
    const oldEndsAt = prior.ends_at;
    const newEndsAt = updated.ends_at;
    if (oldEndsAt?.getTime() !== newEndsAt?.getTime()) {
      await emit('incentive.value_changed', () =>
        buildIncentiveValueChangedPayload({
          ...identity('POLL', updated),
          changedFields: ['ends_at'],
          oldEndsAt,
          newEndsAt,
        }),
      );
    }
    return updated;
  });
}

// Option labels have no incentive message type.
export async function createPollOption(pollId: string, label: string, image_url?: string | null) {
  return withWebhooks((tx) =>
    tx.pollOption.create({
      data: { poll_id: pollId, label: text(label, 'label'), image_url: image_url ?? null },
    }),
  );
}

export async function updatePollOption(id: string, label: string, image_url?: string | null) {
  const { option, replacedImage } = await withWebhooks(async (tx) => {
    const prior = await tx.pollOption.findUnique({ where: { id } });
    if (!prior) throw httpError(404, 'Poll option not found');
    // `image_url` omitted keeps the current image; a value (or null) replaces
    // or clears it, and the replaced upload is deleted after commit.
    const updated = await tx.pollOption.update({
      where: { id },
      data: {
        label: text(label, 'label'),
        ...(image_url !== undefined ? { image_url } : {}),
      },
    });
    return {
      option: updated,
      replacedImage:
        image_url !== undefined && prior.image_url !== image_url ? prior.image_url : null,
    };
  });
  // Filesystem changes cannot roll back with SQLite. Clean up only after commit.
  await deleteUploadByUrl(replacedImage);
  return option;
}

export type TargetData = Pick<
  Prisma.FundTargetUncheckedCreateInput,
  'title' | 'description' | 'external_id' | 'target_cents' | 'is_active' | 'channel_id' | 'event_id'
>;

export async function createTarget(input: CreateInput<TargetData> & { is_complete?: unknown }) {
  return withWebhooks(async (tx, emit) => {
    const data = { ...input };
    noManualCompletion(data);
    const event_id = await createIdentity(tx, data);
    integer(data.target_cents, 'target_cents', 1);
    const created = await tx.fundTarget.create({
      data: { ...data, event_id, is_complete: undefined },
    });
    await emit('incentive.created', () =>
      buildIncentiveCreatedPayload({
        ...identity('TARGET', created),
        isActive: created.is_active,
        createdAt: created.created_at,
        targetCents: created.target_cents,
      }),
    );
    return created;
  });
}

export async function updateTarget(
  id: string,
  data: Partial<TargetData> & { is_complete?: unknown },
) {
  return withWebhooks(async (tx, emit) => {
    data = { ...data };
    noManualCompletion(data);
    await validateIdentity(tx, data);
    if (data.target_cents !== undefined) integer(data.target_cents, 'target_cents', 1);
    const prior = await tx.fundTarget.findUnique({ where: { id } });
    if (!prior) throw httpError(404, 'Target not found');
    await keepEvent(tx, data, prior);
    if (data.channel_id !== undefined && data.channel_id !== prior.channel_id) {
      await protectMove(tx, 'TARGET', id);
      if (
        data.channel_id !== null &&
        (await tx.channelDefaultTarget.count({
          where: { target_id: id, channel_id: { not: data.channel_id } },
        }))
      )
        throw httpError(409, 'Remove this target from its Default target lists before moving it.');
    }
    const updated = await tx.fundTarget.update({
      where: { id },
      data: {
        ...data,
        is_complete: undefined,
        ...(data.target_cents !== undefined && data.target_cents !== prior.target_cents
          ? { is_complete: prior.current_cents >= data.target_cents }
          : {}),
      },
    });
    await publishActivation(emit, 'TARGET', prior, updated);
    if (prior.target_cents !== updated.target_cents) {
      await emit('incentive.value_changed', () =>
        buildIncentiveValueChangedPayload({
          ...identity('TARGET', updated),
          changedFields: ['target_cents'],
          oldTargetCents: prior.target_cents,
          newTargetCents: updated.target_cents,
        }),
      );
    }
    return updated;
  });
}

export type RewardData = Pick<
  Prisma.RewardUncheckedCreateInput,
  | 'title'
  | 'description'
  | 'external_id'
  | 'type'
  | 'cost_cents'
  | 'quantity_total'
  | 'is_active'
  | 'custom_type_label'
  | 'image_url'
  | 'channel_id'
  | 'event_id'
  | 'option_sets'
  | 'max_per_donation'
  | 'max_per_account'
>;

/** One sellable variant row of a reward's replace-set update (#67). */
export interface RewardVariantInput {
  id?: string;
  options: Record<string, string>;
  sort_order?: number;
  quantity_total?: number | null;
  is_active?: boolean;
}

/** Canonical variant identity: sorted "color=Black|size=Large", JSON options. */
function variantIdentity(options: unknown): { options: string; options_key: string } {
  if (!options || typeof options !== 'object' || Array.isArray(options))
    throw httpError(400, 'Variant options must be a non-empty object of strings');
  const entries = Object.entries(options as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : 1,
  );
  if (
    !entries.length ||
    entries.some(([name, value]) => !name || typeof value !== 'string' || !value)
  )
    throw httpError(400, 'Variant options must be a non-empty object of strings');
  return {
    options: JSON.stringify(Object.fromEntries(entries)),
    options_key: entries.map(([name, value]) => `${name}=${value as string}`).join('|'),
  };
}

/**
 * Replace-set variant update (#67/D6): submitted rows are created or corrected
 * in place (label corrections propagate to claims), omitted rows are removed.
 * Removal is blocked by allocation history (D5) — claims are history even when
 * reversed (removeIncentive precedent) — or by a pending pledge still using the
 * row, since fulfillment re-reads PledgeItem.variant_id.
 */
/**
 * Pledges whose lines can still be fulfilled and so still need their variant_id
 * (PledgeItem.variant_id is SetNull). A POOLED pledge is fulfilled by a late
 * payment in ANY status short of linked fulfillment (resolvePledge returns it by
 * token even when EXPIRED or CANCELLED). A LEGACY pledge is fulfilled only while
 * OPEN; a late LEGACY receipt is cash-only. PAYMENT_REVIEW stays protected.
 */
const STILL_FULFILLABLE_PLEDGE: Prisma.PendingPledgeWhereInput = {
  fulfilled_by_donation_id: null,
  OR: [{ format: 'POOLED' }, { status: { in: ['OPEN', 'PAYMENT_REVIEW'] } }],
};

/** Parsed stored option_sets (normalizeOptionSets wrote them), or null when the reward has none. */
function parseOptionSets(stored: string | null): { name: string; values: string[] }[] | null {
  return stored ? (JSON.parse(stored) as { name: string; values: string[] }[]) : null;
}

/**
 * A variant row must name exactly the option sets' names, each with one of that set's values
 * (#67), so the stored definition and the sellable rows cannot drift apart.
 */
function variantMatchesSets(
  options: Record<string, string>,
  sets: { name: string; values: string[] }[],
): boolean {
  const names = Object.keys(options);
  return (
    names.length === sets.length &&
    sets.every((set) => names.includes(set.name) && set.values.includes(options[set.name]!))
  );
}

const VARIANT_SETS_MESSAGE =
  'Variant options must use exactly the reward option sets and one of each set’s values';

/**
 * `optionSets` is the reward's stored definition after this save. Without resent variants, an
 * option_sets change is accepted only if every existing row still conforms (409): rejecting
 * keeps live rows, claims and pledge lines untouched, where auto-pruning would hit history.
 */
async function applyVariantsTx(
  tx: Tx,
  rewardId: string,
  inputs: RewardVariantInput[] | undefined,
  optionSets: string | null,
  setsChanged = false,
) {
  const sets = parseOptionSets(optionSets);
  if (inputs === undefined) {
    if (sets && setsChanged) {
      const rows = await tx.rewardVariant.findMany({ where: { reward_id: rewardId } });
      if (rows.some((row) => !variantMatchesSets(JSON.parse(row.options), sets)))
        throw httpError(
          409,
          'Existing variants do not match the new option sets. Send updated variants with the change.',
        );
    }
    return;
  }
  if (!Array.isArray(inputs)) throw httpError(400, 'variants must be an array');
  const prior = await tx.rewardVariant.findMany({
    where: { reward_id: rewardId },
    orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
  });
  const priorById = new Map(prior.map((row) => [row.id, row]));
  const plans = inputs.map((input, index) => {
    const row = input?.id ? priorById.get(input.id) : undefined;
    if (input?.id && !row) throw httpError(400, 'Unknown reward variant');
    const quantityTotal = input?.quantity_total ?? null;
    if (quantityTotal !== null) integer(quantityTotal, 'quantity_total', 0);
    if (input?.sort_order !== undefined) integer(input.sort_order, 'sort_order', 0);
    if (input?.is_active !== undefined && typeof input.is_active !== 'boolean')
      throw httpError(400, 'is_active must be a boolean');
    const identity = variantIdentity(input?.options);
    if (sets && !variantMatchesSets(JSON.parse(identity.options), sets))
      throw httpError(400, VARIANT_SETS_MESSAGE);
    return {
      row,
      index,
      identity,
      data: {
        sort_order: input?.sort_order ?? index,
        quantity_total: quantityTotal,
        is_active: input?.is_active ?? true,
      },
    };
  });
  // A reward with variant rows has no variant-less base unit, so a pending line that holds
  // the reward without an option could no longer be fulfilled (the donor would pay for nothing).
  if (
    !prior.length &&
    plans.length &&
    (await tx.pledgeItem.count({
      where: {
        kind: 'REWARD',
        target_id: rewardId,
        variant_id: null,
        pledge: STILL_FULFILLABLE_PLEDGE,
      },
    })) > 0
  )
    throw httpError(
      409,
      'Pending pledges hold this reward without an option. Wait for them to resolve before adding options.',
    );
  const kept = new Set<string>();
  const keys = new Set<string>();
  for (const plan of plans) {
    if (plan.row) {
      if (kept.has(plan.row.id)) throw httpError(400, 'Duplicate reward variant');
      kept.add(plan.row.id);
    }
    if (keys.has(plan.identity.options_key)) throw httpError(400, 'Duplicate reward variant');
    keys.add(plan.identity.options_key);
  }
  for (const row of prior) {
    if (kept.has(row.id)) continue;
    protectHistory(await tx.rewardClaim.count({ where: { variant_id: row.id } }));
    if (
      (await tx.pledgeItem.count({
        where: { variant_id: row.id, pledge: STILL_FULFILLABLE_PLEDGE },
      })) > 0
    )
      throw httpError(409, 'This is in a pending pledge. Deactivate it instead.');
    await tx.rewardVariant.delete({ where: { id: row.id } });
  }
  // Phase 1: park every kept row whose key changes on a unique temporary key, so a swap or
  // rotation of labels never collides with a row that has not been updated yet (the
  // @@unique([reward_id, options_key]) is checked per statement). Row ids are unique, so the
  // temporary key cannot clash with another row or a real key.
  for (const plan of plans) {
    if (plan.row && plan.row.options_key !== plan.identity.options_key)
      await tx.rewardVariant.update({
        where: { id: plan.row.id },
        data: { options_key: `__relabel:${plan.row.id}` },
      });
  }
  // Phase 2: final keys and the remaining fields.
  for (const plan of plans) {
    const fields = { ...plan.identity, ...plan.data };
    if (plan.row) await tx.rewardVariant.update({ where: { id: plan.row.id }, data: fields });
    else await tx.rewardVariant.create({ data: { ...fields, reward_id: rewardId } });
  }
}

export async function updateReward(
  id: string,
  data: Partial<RewardData> & { variants?: RewardVariantInput[] },
) {
  const { reward, replacedImage, variants } = await withWebhooks(async (tx, emit) => {
    data = { ...data };
    await validateIdentity(tx, data);
    validateReward(data);
    const { variants: variantInputs, ...fields } = data;
    const prior = await tx.reward.findUnique({ where: { id } });
    if (!prior) throw httpError(404, 'Reward not found');
    await keepEvent(tx, data, prior);
    if (
      (data.channel_id !== undefined && data.channel_id !== prior.channel_id) ||
      (data.type !== undefined && data.type !== prior.type)
    )
      await protectMove(tx, 'REWARD', id);
    const updated = await tx.reward.update({ where: { id }, data: fields });
    await applyVariantsTx(
      tx,
      id,
      variantInputs,
      updated.option_sets,
      data.option_sets !== undefined,
    );
    await publishActivation(emit, 'REWARD', prior, updated);
    if (prior.cost_cents !== updated.cost_cents) {
      await emit('incentive.value_changed', () =>
        buildIncentiveValueChangedPayload({
          ...identity('REWARD', updated),
          changedFields: ['cost_cents'],
          oldCostCents: prior.cost_cents,
          newCostCents: updated.cost_cents,
        }),
      );
    }
    return {
      reward: updated,
      replacedImage: prior.image_url !== updated.image_url ? prior.image_url : null,
      variants: await tx.rewardVariant.findMany({
        where: { reward_id: id },
        orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
      }),
    };
  });
  // Filesystem changes cannot roll back with SQLite. Clean up only after commit.
  await deleteUploadByUrl(replacedImage);
  return { ...reward, variants };
}

export async function createReward(
  input: CreateInput<RewardData> & { variants?: RewardVariantInput[] },
) {
  return withWebhooks(async (tx, emit) => {
    const { variants: variantInputs, ...data } = { ...input };
    const event_id = await createIdentity(tx, data);
    validateReward(data, true);
    const created = await tx.reward.create({ data: { ...data, event_id } });
    await applyVariantsTx(tx, created.id, variantInputs, created.option_sets);
    await emit('incentive.created', () =>
      buildIncentiveCreatedPayload({
        ...identity('REWARD', created),
        isActive: created.is_active,
        createdAt: created.created_at,
        costCents: created.cost_cents,
      }),
    );
    return {
      ...created,
      variants: await tx.rewardVariant.findMany({
        where: { reward_id: created.id },
        orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
      }),
    };
  });
}
