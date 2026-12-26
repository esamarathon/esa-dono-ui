// Import an Event and its incentive proposals from Crew Corner into dono.
//
// Data source: Crew Corner's internal incentives export
// (GET /api/v1/events/<slug>/incentives, bearer token with the `incentives`
// scope). Target: this database, through the normal incentive services so
// webhook messages commit with the change (withWebhooks).
//
// Mapping (IncentiveProposal.type → dono incentive):
//   goal                          → FundTarget (target_cents = suggestedAmount)
//   bidwar / open_bidwar          → Poll       (options from optionsJson;
//                                               open_bidwar allows write-ins)
//   naming / chain / other        → Reward     (CUSTOM, cost_cents)
// By default only `approved` and `shortlisted` proposals import (--statuses
// widens it, e.g. for an Event whose proposals are not curated yet); every
// proposal is still accounted for in the report with its action or a skip
// reason.
//
// Import identity: Reward/Poll/FundTarget.external_id = "crew-corner:incentive:<id>"
// (the Donation.external_id convention). Re-runs update only rows the importer
// stamped — hand-made incentives are never touched.
//
// A proposal whose type changed since its import is a SKIP: the incentive that
// exists may hold contributions, so an operator decides what happens to it.
//
// Local dono state is never synced from Crew Corner: imported incentives start
// INACTIVE (the repo convention for unannounced incentives), and is_active,
// ends_at, quantities and Event activation stay manual (see
// docs/admin-event-setup.md). suggestedAmount is read as major currency units
// (500 = 500.00) and converted to integer cents.

import prisma from '../lib/prisma.js';
import { createEvent, updateEvent } from '../services/events.js';
import { createChannel } from '../services/channels.js';
import {
  createTarget,
  updateTarget,
  createPoll,
  updatePoll,
  createPollOption,
  createReward,
  updateReward,
} from '../services/incentiveLifecycle.js';

export type CcProposal = {
  id: number;
  type: string;
  name: string;
  description: string | null;
  shortDescription: string | null;
  suggestedAmount: number | null;
  options: string[] | null;
  optionMaxLength: number | null;
  closeAtHint: string | null;
  postRun: boolean;
  changesRun: boolean;
  status: string;
  category: { id: number; name: string; game: string };
};

export type CcExport = {
  event: {
    id: number;
    slug: string;
    name: string;
    startsAt: string;
    endsAt: string;
    timeZone: string;
  };
  streams: { id: number; name: string; ordering: number }[];
  incentives: CcProposal[];
};

export type ImportOptions = {
  /** dono Event slug; defaults to the Crew Corner event slug. */
  slug?: string;
  /** Crew Corner stream id for the Channel's schedule_stream_id; defaults to the first stream. */
  streamId?: number;
  /** dono Channel name; defaults to the stream's name. */
  channelName?: string;
  /** dono Event theme, only used at Event creation. */
  theme?: 'winter' | 'summer';
  /** Proposal statuses to import; defaults to approved + shortlisted. */
  statuses?: string[];
};

export type Line = {
  action: 'CREATE' | 'UPDATE' | 'UNCHANGED' | 'SKIP';
  /** PROPOSAL marks a source proposal with no dono counterpart (SKIP only). */
  kind: 'EVENT' | 'CHANNEL' | 'TARGET' | 'POLL' | 'REWARD' | 'PROPOSAL';
  title: string;
  detail?: string;
};

export type ImportReport = {
  eventSlug: string;
  lines: Line[];
  counts: { create: number; update: number; unchanged: number; skip: number; notImported: number };
  applied: boolean;
};

export type Mapping =
  | { kind: 'TARGET'; title: string; description: string | null; targetCents: number }
  | {
      kind: 'POLL';
      title: string;
      description: string | null;
      allowCustomEntries: boolean;
      maxEntryChars: number | null;
      options: string[];
    }
  | {
      kind: 'REWARD';
      title: string;
      description: string | null;
      costCents: number;
      customTypeLabel: string;
    };

export const DEFAULT_STATUSES = ['approved', 'shortlisted'];
const CUSTOM_TYPE_LABELS: Record<string, string> = {
  naming: 'Naming',
  chain: 'Chain',
  other: 'Other',
};

export function incentiveExternalId(proposalId: number): string {
  return `crew-corner:incentive:${proposalId}`;
}

function toCents(amount: number): number {
  return Math.round(amount * 100);
}

/**
 * One proposal → one dono incentive, or a skip reason. Every proposal in an
 * imported status must reach CREATE/UPDATE/UNCHANGED; a skip is a proposal the
 * operator must resolve by hand (`notImported` marks the routine status
 * filter).
 */
export function mapProposal(
  proposal: CcProposal,
  statuses: string[] = DEFAULT_STATUSES,
): { mapping: Mapping; externalId: string } | { skip: string; notImported: boolean } {
  if (!statuses.includes(proposal.status)) {
    return {
      skip: `status ${proposal.status} — imported statuses are ${statuses.join(', ')}`,
      notImported: true,
    };
  }
  const description = proposal.description ?? proposal.shortDescription ?? null;
  // The services store trimmed text; trim here too or every re-run sees a change.
  const title = proposal.name.trim();

  if (proposal.type === 'goal') {
    if (proposal.suggestedAmount == null)
      return { skip: 'goal without a suggested amount', notImported: false };
    const targetCents = toCents(proposal.suggestedAmount);
    if (targetCents < 1)
      return { skip: 'goal with a non-positive suggested amount', notImported: false };
    return {
      mapping: { kind: 'TARGET', title, description, targetCents },
      externalId: incentiveExternalId(proposal.id),
    };
  }

  if (proposal.type === 'bidwar' || proposal.type === 'open_bidwar') {
    const options = [
      ...new Set((proposal.options ?? []).map((label) => label.trim()).filter(Boolean)),
    ];
    if (proposal.type === 'bidwar' && options.length === 0)
      return { skip: 'bidwar without options', notImported: false };
    return {
      mapping: {
        kind: 'POLL',
        title,
        description,
        allowCustomEntries: proposal.type === 'open_bidwar',
        maxEntryChars: proposal.type === 'open_bidwar' ? (proposal.optionMaxLength ?? null) : null,
        options,
      },
      externalId: incentiveExternalId(proposal.id),
    };
  }

  const customTypeLabel = CUSTOM_TYPE_LABELS[proposal.type];
  if (!customTypeLabel)
    return { skip: `unknown proposal type "${proposal.type}"`, notImported: false };
  if (proposal.suggestedAmount == null)
    return { skip: `${proposal.type} without a suggested amount`, notImported: false };
  const costCents = toCents(proposal.suggestedAmount);
  if (costCents < 1)
    return { skip: `${proposal.type} with a non-positive suggested amount`, notImported: false };
  return {
    mapping: { kind: 'REWARD', title, description, costCents, customTypeLabel },
    externalId: incentiveExternalId(proposal.id),
  };
}

/** Fetch the export from a Crew Corner instance. */
export async function fetchExport(baseUrl: string, token: string, slug: string): Promise<CcExport> {
  const url = `${baseUrl.replace(/\/$/, '')}/api/v1/events/${encodeURIComponent(slug)}/incentives`;
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const body = await res.text();
    throw Error(`Crew Corner export failed: HTTP ${res.status} ${body.slice(0, 300)}`);
  }
  const body = (await res.json()) as CcExport;
  if (!body?.event?.slug || !Array.isArray(body.incentives)) {
    throw Error('Crew Corner export has an unexpected shape (event/incentives missing)');
  }
  return body;
}

/** Field-level diff bag applied through the incentive services. */
type UpdateBag = {
  title?: string;
  description?: string | null;
  targetCents?: number;
  costCents?: number;
  customTypeLabel?: string;
  allowCustomEntries?: boolean;
  maxEntryChars?: number | null;
};

type IncentivePlan = {
  line: Line;
  targetId?: string;
  update?: UpdateBag;
  /** Poll option labels to add; existing dono options are never removed. */
  addOptions?: string[];
};

type StampedRow = {
  id: string;
  event_id: string;
  title: string;
  description: string | null;
  target_cents?: number;
  cost_cents?: number;
  custom_type_label?: string | null;
  allow_custom_entries?: boolean;
  max_entry_chars?: number | null;
};

function contextLine(proposal: CcProposal): string {
  return `${proposal.category.game} — ${proposal.category.name}`;
}

function planIncentive(
  mapping: Mapping,
  proposal: CcProposal,
  existing: StampedRow | null,
  donoOptions: string[],
  eventId: string | undefined,
): IncentivePlan {
  const context = contextLine(proposal);
  if (!existing) {
    return {
      line: { action: 'CREATE', kind: mapping.kind, title: mapping.title, detail: context },
    };
  }
  // `eventId` is undefined when this run would create the Event.
  if (existing.event_id !== eventId) {
    throw Error(
      `${incentiveExternalId(proposal.id)} exists on another Event — refusing to move it (copy instead)`,
    );
  }

  const update: UpdateBag = {};
  const changed: string[] = [];
  const diff = (field: keyof UpdateBag, want: UpdateBag[keyof UpdateBag], have: unknown) => {
    if (want === undefined || have === want) return;
    update[field] = want as never;
    changed.push(field);
  };
  diff('title', mapping.title, existing.title);
  diff('description', mapping.description, existing.description);
  if (mapping.kind === 'TARGET') diff('targetCents', mapping.targetCents, existing.target_cents);
  if (mapping.kind === 'REWARD') {
    diff('costCents', mapping.costCents, existing.cost_cents);
    diff('customTypeLabel', mapping.customTypeLabel, existing.custom_type_label);
  }
  if (mapping.kind === 'POLL') {
    diff('allowCustomEntries', mapping.allowCustomEntries, existing.allow_custom_entries);
    diff('maxEntryChars', mapping.maxEntryChars, existing.max_entry_chars);
  }

  let addOptions: string[] = [];
  let keptOptions: string[] = [];
  if (mapping.kind === 'POLL' && mapping.options.length > 0) {
    addOptions = mapping.options.filter((label) => !donoOptions.includes(label));
    keptOptions = donoOptions.filter((label) => !mapping.options.includes(label));
  }

  const parts: string[] = [];
  if (changed.length) parts.push(`fields: ${changed.join(', ')}`);
  if (addOptions.length) parts.push(`add options: ${addOptions.join(', ')}`);
  if (keptOptions.length) parts.push(`dono-only options kept: ${keptOptions.join(', ')}`);
  return {
    line: {
      action: changed.length || addOptions.length ? 'UPDATE' : 'UNCHANGED',
      kind: mapping.kind,
      title: mapping.title,
      detail: [context, ...parts].join(' · '),
    },
    targetId: existing.id,
    update: changed.length ? update : undefined,
    addOptions,
  };
}

/**
 * The rows this importer stamped with `externalId`, by kind. `external_id` is
 * unique per table only, so a proposal that changed type is found under its old
 * kind rather than imported a second time.
 */
async function findStamped(
  externalId: string,
): Promise<Partial<Record<Mapping['kind'], StampedRow>>> {
  const where = { external_id: externalId };
  const [target, poll, reward] = await Promise.all([
    prisma.fundTarget.findUnique({ where }),
    prisma.poll.findUnique({ where }),
    prisma.reward.findUnique({ where }),
  ]);
  return {
    ...(target ? { TARGET: target } : {}),
    ...(poll ? { POLL: poll } : {}),
    ...(reward ? { REWARD: reward } : {}),
  };
}

/**
 * Plan and (with `apply`) perform the import. Every proposal in `input` yields
 * exactly one report line: CREATE, UPDATE, UNCHANGED or SKIP with a reason.
 * The Event is matched by slug and never renamed; a Channel is created only
 * when the Event has none wired to this Crew Corner event yet. Everything is
 * planned before the first write, so a conflict stops the dry run and `apply`
 * alike and never leaves a half-created Event.
 */
export async function runImport(
  input: CcExport,
  opts: ImportOptions,
  { apply }: { apply: boolean },
): Promise<ImportReport> {
  const lines: Line[] = [];
  const counts = { create: 0, update: 0, unchanged: 0, skip: 0, notImported: 0 };
  const targetSlug = opts.slug ?? input.event.slug;

  const record = (line: Line) => {
    lines.push(line);
    // Counts cover incentives only; EVENT/CHANNEL lines are setup and SKIP is
    // counted at the call site (it splits into `skip` and `notImported`).
    if (line.kind === 'EVENT' || line.kind === 'CHANNEL' || line.kind === 'PROPOSAL') return;
    if (line.action === 'CREATE') counts.create += 1;
    else if (line.action === 'UPDATE') counts.update += 1;
    else if (line.action === 'UNCHANGED') counts.unchanged += 1;
  };

  // ---- Event (matched by slug; never renamed or activated here) ----
  const existingEvent = await prisma.event.findUnique({
    where: { slug: targetSlug },
    select: { id: true, name: true, slug: true, primary_channel_id: true },
  });
  const willCreateEvent = !existingEvent;
  if (!existingEvent) {
    const theme = opts.theme ?? null;
    record({
      action: 'CREATE',
      kind: 'EVENT',
      title: input.event.name,
      detail: `slug ${targetSlug}${theme ? ` · theme ${theme}` : ''}`,
    });
  } else {
    const note =
      existingEvent.name !== input.event.name
        ? `slug ${targetSlug} · dono name "${existingEvent.name}" differs from Crew Corner "${input.event.name}" — not synced`
        : `slug ${targetSlug}`;
    record({ action: 'UNCHANGED', kind: 'EVENT', title: existingEvent.name, detail: note });
  }

  // ---- Channel (one per Event, wired to this Crew Corner schedule) ----
  const stream = opts.streamId
    ? input.streams.find((s) => s.id === opts.streamId)
    : input.streams[0];
  if (opts.streamId && !stream) {
    throw Error(`Crew Corner stream ${opts.streamId} does not exist on ${input.event.slug}`);
  }
  const existingChannel = existingEvent
    ? await prisma.channel.findFirst({
        where: { event_id: existingEvent.id, schedule_slug: input.event.slug },
        select: { id: true, name: true, schedule_stream_id: true },
      })
    : null;
  const channelName = opts.channelName ?? stream?.name ?? input.event.name;
  if (!existingChannel) {
    // Channel names are unique across all Events.
    const taken = await prisma.channel.findUnique({
      where: { name: channelName.trim() },
      select: { event: { select: { slug: true } } },
    });
    if (taken) {
      throw Error(
        `Channel name "${channelName.trim()}" is already used on Event ${taken.event.slug} — pass --channel-name`,
      );
    }
    record({
      action: 'CREATE',
      kind: 'CHANNEL',
      title: channelName,
      detail: `schedule_slug ${input.event.slug}${stream ? ` · stream ${stream.id}` : ''}`,
    });
  } else {
    record({
      action: 'UNCHANGED',
      kind: 'CHANNEL',
      title: existingChannel.name,
      detail: `schedule_slug ${input.event.slug} · stream ${existingChannel.schedule_stream_id ?? 'unset'}`,
    });
  }

  // ---- Primary Channel: fill a missing primary so the Event can be activated ----
  const needsPrimary = willCreateEvent || !existingEvent?.primary_channel_id;
  const primaryName = existingChannel?.name ?? channelName;
  if (needsPrimary) {
    record({
      action: 'UPDATE',
      kind: 'EVENT',
      title: existingEvent?.name ?? input.event.name,
      detail: `set primary channel to "${primaryName}"`,
    });
  }

  // ---- Incentives: every proposal gets exactly one line ----
  const statuses = opts.statuses ?? DEFAULT_STATUSES;
  const plans: { mapping: Mapping; externalId: string; plan: IncentivePlan }[] = [];
  for (const proposal of input.incentives) {
    const mapped = mapProposal(proposal, statuses);
    if ('skip' in mapped) {
      if (mapped.notImported) counts.notImported += 1;
      else counts.skip += 1;
      record({
        action: 'SKIP',
        kind: 'PROPOSAL',
        title: proposal.name,
        detail: `${contextLine(proposal)} · ${mapped.skip}`,
      });
      continue;
    }
    const { mapping, externalId } = mapped;
    const stamped = await findStamped(externalId);
    const existing = stamped[mapping.kind] ?? null;
    const [otherKind] = Object.keys(stamped).filter((kind) => kind !== mapping.kind);
    if (otherKind) {
      counts.skip += 1;
      record({
        action: 'SKIP',
        kind: 'PROPOSAL',
        title: mapping.title,
        detail:
          `${contextLine(proposal)} · already imported as ${otherKind}, but its type is now ` +
          `${proposal.type} (${mapping.kind}) — resolve the existing incentive by hand`,
      });
      continue;
    }
    const donoOptions =
      mapping.kind === 'POLL' && existing
        ? (
            await prisma.pollOption.findMany({
              where: { poll_id: existing.id },
              select: { label: true },
            })
          ).map((o) => o.label)
        : [];
    const plan = planIncentive(mapping, proposal, existing, donoOptions, existingEvent?.id);
    record(plan.line);
    plans.push({ mapping, externalId, plan });
  }
  if (!apply) return { eventSlug: targetSlug, lines, counts, applied: apply };

  // ---- Apply the setup (event, channel, primary) ----
  let eventId = existingEvent?.id;
  let channelId = existingChannel?.id;
  if (!eventId) {
    const created = await createEvent({
      name: input.event.name,
      slug: targetSlug,
      theme: opts.theme ?? null,
    });
    eventId = created.id;
  }
  if (!channelId) {
    const created = await createChannel({
      name: channelName,
      event_id: eventId,
      schedule_slug: input.event.slug,
      schedule_stream_id: stream?.id ?? null,
    });
    channelId = created.id;
  }
  if (needsPrimary) await updateEvent(eventId, { primary_channel_id: channelId });

  for (const { mapping, externalId, plan } of plans) {
    if (plan.line.action === 'CREATE') {
      const shared = {
        title: mapping.title,
        description: mapping.description,
        is_active: false,
        channel_id: null,
        event_id: eventId,
        external_id: externalId,
      };
      if (mapping.kind === 'TARGET')
        await createTarget({ ...shared, target_cents: mapping.targetCents });
      else if (mapping.kind === 'POLL')
        await createPoll({
          ...shared,
          allow_custom_entries: mapping.allowCustomEntries,
          max_entry_chars: mapping.maxEntryChars,
          options: { create: mapping.options.map((label) => ({ label })) },
        });
      else
        await createReward({
          ...shared,
          type: 'CUSTOM',
          custom_type_label: mapping.customTypeLabel,
          cost_cents: mapping.costCents,
        });
      continue;
    }
    if (plan.line.action !== 'UPDATE') continue;

    // UPDATE: only changed fields, only stamped rows. Poll options are added,
    // never removed — votes are history.
    const bag = plan.update ?? {};
    const id = plan.targetId!;
    if (mapping.kind === 'TARGET') {
      await updateTarget(id, {
        ...(bag.title !== undefined ? { title: bag.title } : {}),
        ...(bag.description !== undefined ? { description: bag.description } : {}),
        ...(bag.targetCents !== undefined ? { target_cents: bag.targetCents } : {}),
      });
    } else if (mapping.kind === 'POLL') {
      await updatePoll(id, {
        ...(bag.title !== undefined ? { title: bag.title } : {}),
        ...(bag.description !== undefined ? { description: bag.description } : {}),
        ...(bag.allowCustomEntries !== undefined
          ? { allow_custom_entries: bag.allowCustomEntries }
          : {}),
        ...(bag.maxEntryChars !== undefined ? { max_entry_chars: bag.maxEntryChars } : {}),
      });
      for (const label of plan.addOptions ?? []) await createPollOption(id, label);
    } else {
      await updateReward(id, {
        ...(bag.title !== undefined ? { title: bag.title } : {}),
        ...(bag.description !== undefined ? { description: bag.description } : {}),
        ...(bag.costCents !== undefined ? { cost_cents: bag.costCents } : {}),
        ...(bag.customTypeLabel !== undefined ? { custom_type_label: bag.customTypeLabel } : {}),
      });
    }
  }

  return { eventSlug: targetSlug, lines, counts, applied: apply };
}

/** Human-readable plan/report for the CLI. */
export function formatReport(report: ImportReport): string {
  const out: string[] = [];
  out.push(
    `Crew Corner import — ${report.eventSlug}${report.applied ? ' (applied)' : ' (dry run)'}`,
  );
  for (const line of report.lines) {
    out.push(
      `  ${line.action.padEnd(9)} ${line.kind.padEnd(7)} ${line.title}${line.detail ? ` — ${line.detail}` : ''}`,
    );
  }
  const c = report.counts;
  out.push(
    `Incentives: ${c.create} create, ${c.update} update, ${c.unchanged} unchanged, ` +
      `${c.skip} need a decision, ${c.notImported} not imported (outside the status filter).`,
  );
  if (!report.applied) out.push('Dry run: nothing written. Re-run with --apply.');
  return out.join('\n');
}
