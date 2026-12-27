import { beforeAll, afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { createFailTrigger, dropFailTrigger } from '../helpers/failTrigger.js';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';
import prisma from '../../lib/prisma.js';
import {
  DEFAULT_MAX_ENTRY_CHARS,
  planAutoPollPick,
  planPledge,
  type PledgePlan,
} from '@dono/shared';
import { createPledge, type PledgeItemInput } from '../../services/pledge.js';
import { invalidateFlagCache } from '../../services/featureFlags.js';
import { createTestChannel, DEFAULT_EVENT_ID, ensureDefaultEvent } from '../helpers/fixtures.js';

beforeAll(async () => {
  await ensureDefaultEvent(prisma);
});

vi.mock('../../services/email.js', () => ({ sendMagicLink: vi.fn().mockResolvedValue(undefined) }));

const channels: string[] = [];
const donors: string[] = [];
const drafts: string[] = [];
const rewards: string[] = [];
const targets: string[] = [];
const polls: string[] = [];
afterEach(async () => {
  await dropFailTrigger(prisma, 'reject_pledge_hold');
  await prisma.pendingPledge.deleteMany({ where: { draft_id: { in: drafts } } });
  await prisma.donor.deleteMany({ where: { id: { in: donors } } });
  await prisma.reward.deleteMany({ where: { id: { in: rewards } } });
  await prisma.fundTarget.deleteMany({ where: { id: { in: targets } } });
  await prisma.poll.deleteMany({ where: { id: { in: polls } } });
  await prisma.channel.deleteMany({ where: { id: { in: channels } } });
  channels.length =
    donors.length =
    drafts.length =
    rewards.length =
    targets.length =
    polls.length =
      0;
});
afterAll(() => prisma.$disconnect());

describe('pooled pledge creation on SQLite', () => {
  it('creates one immutable draft with its own funding on concurrent retries, before any comparison', async () => {
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const donor = await prisma.donor.create({
      data: { email: `${crypto.randomUUID()}@example.com`, balance_remaining: 975 },
    });
    donors.push(donor.id);
    const draft_id = crypto.randomUUID();
    drafts.push(draft_id);
    const plan = planPledge({
      pledge_amount_cents: 1000,
      selections: [],
      available_wallet_cents: 975,
    });
    const input = {
      draft_id,
      pledge_amount_cents: 1000,
      plan,
      items: [],
      channel_id: channel.id,
      walletDonorId: donor.id,
    };
    const [first, second] = await Promise.all([createPledge(input), createPledge(input)]);
    expect(second).toEqual(first);
    const retry = await createPledge({
      ...input,
      plan: { ...plan, new_money_cents: 999 },
      items: [{ kind: 'TARGET', variant_id: null, target_id: 'deleted', amount_cents: 100 }],
    });
    expect(retry).toEqual(first);
    expect(await prisma.pendingPledge.count({ where: { draft_id } })).toBe(1);
    expect(await prisma.donor.findUnique({ where: { id: donor.id } })).toMatchObject({
      balance_remaining: 25,
      balance_held_cents: 950,
    });
    expect(await prisma.pendingPledge.findFirst({ where: { draft_id } })).toMatchObject({
      format: 'POOLED',
      held_wallet_cents: 950,
      wallet_hold_status: 'HELD',
      wallet_donor_id: donor.id,
      total_cents: 0,
      top_up_cents: 0,
      wallet_discount_cents: 0,
    });
    expect(first).not.toHaveProperty('total_cents');
    expect(first).not.toHaveProperty('top_up_cents');
  });

  it('rolls back a pledge and initial hold together on a late SQLite write failure', async () => {
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const donor = await prisma.donor.create({
      data: { email: `${crypto.randomUUID()}@example.com`, balance_remaining: 1000 },
    });
    donors.push(donor.id);
    const draft_id = crypto.randomUUID();
    drafts.push(draft_id);
    await createFailTrigger(prisma, {
      name: 'reject_pledge_hold',
      table: 'PendingPledge',
      operation: 'INSERT',
      message: 'reject pledge after hold',
    });
    await expect(
      createPledge({
        draft_id,
        pledge_amount_cents: 1000,
        items: [],
        channel_id: channel.id,
        walletDonorId: donor.id,
        plan: planPledge({
          pledge_amount_cents: 1000,
          selections: [],
          available_wallet_cents: 1000,
        }),
      }),
    ).rejects.toThrow();
    expect(await prisma.donor.findUnique({ where: { id: donor.id } })).toMatchObject({
      balance_remaining: 1000,
      balance_held_cents: 0,
    });
    expect(await prisma.pendingPledge.count({ where: { draft_id } })).toBe(0);
  });

  it('rejects live category overage with 400, before comparing plans', async () => {
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const target = await prisma.fundTarget.create({
      data: { event_id: DEFAULT_EVENT_ID, title: 'Overdraw', target_cents: 5000 },
    });
    targets.push(target.id);
    const draft_id = crypto.randomUUID();
    drafts.push(draft_id);
    await expect(
      createPledge({
        draft_id,
        pledge_amount_cents: 1000,
        items: [{ kind: 'TARGET', variant_id: null, target_id: target.id, amount_cents: 1100 }],
        channel_id: channel.id,
        plan: planPledge({
          pledge_amount_cents: 1000,
          selections: [],
          available_wallet_cents: null,
        }),
      }),
    ).rejects.toMatchObject({ status: 400, plan: { overage_cents: { target: 100 } } });
    expect(await prisma.pendingPledge.count({ where: { draft_id } })).toBe(0);
  });

  it('corrects live prices and stock without storing anything until confirmed, then locks price/type', async () => {
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const reward = await prisma.reward.create({
      data: {
        event_id: DEFAULT_EVENT_ID,
        title: 'Shirt',
        type: 'PHYSICAL',
        cost_cents: 300,
        quantity_total: 1,
      },
    });
    rewards.push(reward.id);
    const draft_id = crypto.randomUUID();
    drafts.push(draft_id);
    const input = {
      draft_id,
      pledge_amount_cents: 1000,
      items: [{ kind: 'REWARD' as const, variant_id: null, target_id: reward.id, quantity: 2 }],
      channel_id: channel.id,
    };
    const old = planPledge({
      pledge_amount_cents: 1000,
      available_wallet_cents: null,
      selections: [
        {
          kind: 'REWARD',
          target_id: reward.id,
          amount_cents: 400,
          quantity: 2,
          unit_price_cents: 200,
          reward_type: 'DIGITAL',
          insertion_order: 0,
        },
      ],
    });
    await expect(createPledge({ ...input, plan: old })).rejects.toMatchObject({
      status: 409,
      plan: { requires_shipping: true, usage_cents: { reward: 300 } },
      items: [{ quantity: 1, amount_cents: 300 }],
    });
    expect(await prisma.pendingPledge.count({ where: { draft_id } })).toBe(0);
    const confirmed = planPledge({
      pledge_amount_cents: 1000,
      available_wallet_cents: null,
      selections: [
        {
          kind: 'REWARD',
          target_id: reward.id,
          amount_cents: 300,
          quantity: 1,
          unit_price_cents: 300,
          reward_type: 'PHYSICAL',
          insertion_order: 0,
        },
      ],
    });
    const result = await createPledge({ ...input, plan: confirmed });
    expect(result.items).toMatchObject([
      {
        amount_cents: 300,
        unit_price_cents: 300,
        confirmed_reward_type: 'PHYSICAL',
        source: 'donor',
      },
    ]);
    expect(result).toMatchObject({
      format: 'POOLED',
      pledge_amount_cents: 1000,
      plan: confirmed,
      new_money_cents: 1000,
      channel_name: channel.name,
    });
    if (result.format !== 'POOLED') throw new Error('Expected a pooled pledge');
    // The stored plan names the line at plan time (#FB-33150ba2).
    expect(result.plan.selections[0]!.label).toBe('Shirt');
  });

  it('names every stored line at plan time and returns the Channel name and its Event (#581)', async () => {
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const reward = await prisma.reward.create({
      data: {
        event_id: DEFAULT_EVENT_ID,
        title: 'Shirt',
        type: 'PHYSICAL',
        cost_cents: 500,
        variants: {
          create: [{ options: '{"size":"Large"}', options_key: 'size=Large' }],
        },
      },
      include: { variants: true },
    });
    rewards.push(reward.id);
    const target = await prisma.fundTarget.create({
      data: { event_id: DEFAULT_EVENT_ID, title: 'Runner Pizza Fund', target_cents: 5000 },
    });
    targets.push(target.id);
    const variant = reward.variants[0]!;
    const draft_id = crypto.randomUUID();
    drafts.push(draft_id);
    const items = [
      { kind: 'REWARD' as const, variant_id: variant.id, target_id: reward.id, quantity: 1 },
      { kind: 'TARGET' as const, variant_id: null, target_id: target.id, amount_cents: 500 },
    ];
    const plan = planPledge({
      pledge_amount_cents: 1000,
      available_wallet_cents: null,
      selections: [
        {
          kind: 'REWARD',
          target_id: reward.id,
          variant_id: variant.id,
          amount_cents: 500,
          quantity: 1,
          unit_price_cents: 500,
          reward_type: 'PHYSICAL',
          insertion_order: 0,
        },
        { kind: 'TARGET', target_id: target.id, amount_cents: 500, insertion_order: 1 },
      ],
    });
    const result = await createPledge({
      draft_id,
      pledge_amount_cents: 1000,
      channel_id: channel.id,
      items,
      plan,
    });
    if (result.format !== 'POOLED') throw new Error('Expected a pooled pledge');
    expect(result.plan.selections.map((s) => s.label)).toEqual([
      'Shirt · Large',
      'Runner Pizza Fund',
    ]);
    expect(result.channel_name).toBe(channel.name);
    // The receipt's own Event (#581): name and slug in every read shape.
    const event = await prisma.event.findUniqueOrThrow({ where: { id: DEFAULT_EVENT_ID } });
    expect(result.event_name).toBe(event.name);
    expect(result.event_slug).toBe(event.slug);
  });

  it('allows corrected surviving selections to be resubmitted without losing their insertion order', async () => {
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const target = await prisma.fundTarget.create({
      data: { event_id: DEFAULT_EVENT_ID, title: 'Survivor', target_cents: 5000 },
    });
    targets.push(target.id);
    const draft_id = crypto.randomUUID();
    drafts.push(draft_id);
    const items = [
      { kind: 'TARGET' as const, variant_id: null, target_id: 'removed', amount_cents: 100 },
      { kind: 'TARGET' as const, variant_id: null, target_id: target.id, amount_cents: 100 },
    ];
    const input = {
      draft_id,
      pledge_amount_cents: 1000,
      channel_id: channel.id,
      items,
      plan: planPledge({
        pledge_amount_cents: 1000,
        available_wallet_cents: null,
        selections: items.map((item, insertion_order) => ({ ...item, insertion_order })),
      }),
    };
    const correction = await createPledge(input).then(
      () => {
        throw new Error('Expected a corrected review');
      },
      (error: unknown) => error as { status: number; plan: PledgePlan; items: PledgeItemInput[] },
    );
    expect(correction).toMatchObject({ status: 409, plan: { usage_cents: { target: 100 } } });
    const confirmed = await createPledge({
      ...input,
      plan: correction.plan,
      items: correction.items,
    });
    expect(confirmed).toMatchObject({
      format: 'POOLED',
      plan: {
        selections: [
          {
            target_id: target.id,
            insertion_order: 1,
            reward_type: null,
            // The resubmitted corrected plan carried labels back; they are
            // ignored by the comparison and recaptured at plan time (#FB-33150ba2).
            label: 'Survivor',
          },
        ],
      },
    });
    const spec = yaml.load(
      readFileSync(new URL('../../openapi.yaml', import.meta.url), 'utf8'),
    ) as {
      components: {
        schemas: {
          PlannedSelection: {
            required: string[];
            properties: { reward_type: { type: string; nullable: boolean; enum: unknown[] } };
          };
        };
      };
    };
    if (confirmed.format !== 'POOLED') throw new Error('Expected a pooled pledge');
    const selection = spec.components.schemas.PlannedSelection;
    expect(selection.required).toContain('reward_type');
    const rewardType = selection.properties.reward_type;
    expect(rewardType).toMatchObject({ type: 'string', nullable: true });
    // Focused enum acceptance checks, not full OpenAPI instance validation.
    expect(rewardType.enum).toContain(confirmed.plan.selections[0]!.reward_type);
    for (const value of ['DIGITAL', 'PHYSICAL', 'SHOUTOUT', 'CUSTOM'])
      expect(rewardType.enum).toContain(value);
    for (const value of ['null', 'INVALID']) expect(rewardType.enum).not.toContain(value);
  });

  it.each([
    { comment: 'x'.repeat(501), amount: 100, message: 'Comment exceeds maximum' },
    { display_name: 'x'.repeat(61), amount: 100, message: 'Display name exceeds maximum' },
    { amount: 99, message: 'Selection amount' },
    { amount: 100.5, message: 'Selection amount' },
  ])(
    'validates live text and donor selection cents ($message), without a pledge',
    async ({ comment, display_name, amount, message }) => {
      const channel = await createTestChannel(prisma);
      channels.push(channel.id);
      const target = await prisma.fundTarget.create({
        data: { event_id: DEFAULT_EVENT_ID, title: 'Validation', target_cents: 5000 },
      });
      targets.push(target.id);
      const draft_id = crypto.randomUUID();
      drafts.push(draft_id);
      await expect(
        createPledge({
          draft_id,
          pledge_amount_cents: 1000,
          channel_id: channel.id,
          comment,
          display_name,
          items: [{ kind: 'TARGET', variant_id: null, target_id: target.id, amount_cents: amount }],
          plan: planPledge({
            pledge_amount_cents: 1000,
            selections: [
              { kind: 'TARGET', target_id: target.id, amount_cents: 100, insertion_order: 0 },
            ],
            available_wallet_cents: null,
          }),
        }),
      ).rejects.toMatchObject({ status: 400, message: expect.stringContaining(message) });
      expect(await prisma.pendingPledge.count({ where: { draft_id } })).toBe(0);
    },
  );

  it('filters blocked words with the transaction client rather than deadlocking on global Prisma', async () => {
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const word = await prisma.blockedWord.create({
      data: { word: `blocked${crypto.randomUUID().replaceAll('-', '')}` },
    });
    const draft_id = crypto.randomUUID();
    drafts.push(draft_id);
    try {
      await expect(
        createPledge({
          draft_id,
          pledge_amount_cents: 1000,
          channel_id: channel.id,
          items: [],
          comment: word.word,
          plan: planPledge({
            pledge_amount_cents: 1000,
            selections: [],
            available_wallet_cents: null,
          }),
        }),
      ).rejects.toMatchObject({ status: 400, message: expect.stringContaining('blocked word') });
    } finally {
      await prisma.blockedWord.delete({ where: { id: word.id } });
    }
  });

  it('does not use an email address as authority for Wallet funding', async () => {
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const donor = await prisma.donor.create({
      data: { email: `${crypto.randomUUID()}@example.com`, balance_remaining: 5000 },
    });
    donors.push(donor.id);
    const draft_id = crypto.randomUUID();
    drafts.push(draft_id);
    const result = await createPledge({
      draft_id,
      email: donor.email,
      pledge_amount_cents: 1000,
      items: [],
      channel_id: channel.id,
      plan: planPledge({ pledge_amount_cents: 1000, selections: [], available_wallet_cents: null }),
    });
    expect(result).toMatchObject({ new_money_cents: 1000, wallet_applied_cents: 0 });
    expect(await prisma.donor.findUnique({ where: { id: donor.id } })).toMatchObject({
      balance_remaining: 5000,
      balance_held_cents: 0,
    });
  });
  it('returns the corrected plan with no pledge or hold when available credit changed', async () => {
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const donor = await prisma.donor.create({
      data: { email: `${crypto.randomUUID()}@example.com`, balance_remaining: 975 },
    });
    donors.push(donor.id);
    const draft = crypto.randomUUID();
    drafts.push(draft);
    await expect(
      createPledge({
        channel_id: channel.id,
        items: [],
        draft_id: draft,
        pledge_amount_cents: 1000,
        walletDonorId: donor.id,
        plan: planPledge({
          pledge_amount_cents: 1000,
          selections: [],
          available_wallet_cents: null,
        }),
      }),
    ).rejects.toMatchObject({
      status: 409,
      plan: { wallet_applied_cents: 950, new_money_cents: 50 },
    });
    expect(await prisma.pendingPledge.count({ where: { draft_id: draft } })).toBe(0);
    expect(await prisma.donor.findUnique({ where: { id: donor.id } })).toMatchObject({
      balance_remaining: 975,
      balance_held_cents: 0,
    });
  });

  it('rejects a blank claim answer on a labeled CUSTOM reward item at staging, and stores a supplied one (#78)', async () => {
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const reward = await prisma.reward.create({
      data: {
        event_id: DEFAULT_EVENT_ID,
        title: 'Pick the Next Game',
        type: 'CUSTOM',
        custom_type_label: 'Your game pick',
        cost_cents: 500,
      },
    });
    rewards.push(reward.id);
    const planned = (data: unknown) =>
      planPledge({
        pledge_amount_cents: 1000,
        available_wallet_cents: null,
        selections: [
          {
            kind: 'REWARD',
            target_id: reward.id,
            amount_cents: 500,
            quantity: 1,
            unit_price_cents: 500,
            reward_type: 'CUSTOM',
            insertion_order: 0,
            data,
          },
        ],
      });
    const blankDraft = crypto.randomUUID();
    drafts.push(blankDraft);
    await expect(
      createPledge({
        draft_id: blankDraft,
        pledge_amount_cents: 1000,
        items: [
          {
            kind: 'REWARD',
            variant_id: null,
            target_id: reward.id,
            quantity: 1,
            data: { data: '  ' },
          },
        ],
        channel_id: channel.id,
        plan: planned(null),
      }),
    ).rejects.toMatchObject({ status: 400, message: 'answer is required' });
    expect(await prisma.pendingPledge.count({ where: { draft_id: blankDraft } })).toBe(0);

    const answeredDraft = crypto.randomUUID();
    drafts.push(answeredDraft);
    const answered = await createPledge({
      draft_id: answeredDraft,
      pledge_amount_cents: 1000,
      items: [
        {
          kind: 'REWARD',
          variant_id: null,
          target_id: reward.id,
          quantity: 1,
          data: { data: 'Outer Wilds' },
        },
      ],
      channel_id: channel.id,
      plan: planned({ data: 'Outer Wilds' }),
    });
    expect(answered.items).toMatchObject([{ data: '{"data":"Outer Wilds"}' }]);

    // Clearing the Custom Label makes the same answer field optional.
    await prisma.reward.update({ where: { id: reward.id }, data: { custom_type_label: null } });
    const optionalDraft = crypto.randomUUID();
    drafts.push(optionalDraft);
    const optional = await createPledge({
      draft_id: optionalDraft,
      pledge_amount_cents: 1000,
      items: [{ kind: 'REWARD', variant_id: null, target_id: reward.id, quantity: 1 }],
      channel_id: channel.id,
      plan: planPledge({
        pledge_amount_cents: 1000,
        available_wallet_cents: null,
        selections: [
          {
            kind: 'REWARD',
            target_id: reward.id,
            amount_cents: 500,
            quantity: 1,
            unit_price_cents: 500,
            reward_type: 'CUSTOM',
            insertion_order: 0,
          },
        ],
      }),
    });
    expect(optional.items).toMatchObject([{ data: null }]);
  });

  it('caps a POLL_CUSTOM label at the shared default when max_entry_chars is null (#76)', async () => {
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const poll = await prisma.poll.create({
      data: {
        event_id: DEFAULT_EVENT_ID,
        title: 'Write-in',
        allow_custom_entries: true,
        max_entry_chars: null,
      },
    });
    polls.push(poll.id);
    const selections = (label: string) => [
      {
        kind: 'POLL_CUSTOM' as const,
        variant_id: null,
        target_id: poll.id,
        poll_id: poll.id,
        amount_cents: 100,
        insertion_order: 0,
        data: { label },
      },
    ];
    const planFor = (label: string) =>
      planPledge({
        pledge_amount_cents: 1000,
        available_wallet_cents: null,
        selections: selections(label),
      });
    const items = (label: string) => [
      {
        kind: 'POLL_CUSTOM' as const,
        variant_id: null,
        target_id: poll.id,
        poll_id: poll.id,
        amount_cents: 100,
        data: { label },
      },
    ];

    const tooLongDraft = crypto.randomUUID();
    drafts.push(tooLongDraft);
    const tooLong = 'x'.repeat(DEFAULT_MAX_ENTRY_CHARS + 1);
    await expect(
      createPledge({
        draft_id: tooLongDraft,
        pledge_amount_cents: 1000,
        items: items(tooLong),
        channel_id: channel.id,
        plan: planFor(tooLong),
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: `Entry exceeds maximum of ${DEFAULT_MAX_ENTRY_CHARS} characters`,
    });
    expect(await prisma.pendingPledge.count({ where: { draft_id: tooLongDraft } })).toBe(0);

    const exactDraft = crypto.randomUUID();
    drafts.push(exactDraft);
    const exact = 'y'.repeat(DEFAULT_MAX_ENTRY_CHARS);
    const created = await createPledge({
      draft_id: exactDraft,
      pledge_amount_cents: 1000,
      items: items(exact),
      channel_id: channel.id,
      plan: planFor(exact),
    });
    expect(created.items[0]).toMatchObject({
      source: 'donor',
      data: JSON.stringify({ label: exact }),
    });
  });
});

describe('automatic poll pick at createPledge (#585)', () => {
  const FLAG_NAMES = [
    'auto-poll-pick',
    'auto-poll-pick-with-comment',
    'auto-target-pick-with-comment',
  ];

  async function setFlags(states: Record<string, boolean>) {
    for (const name of FLAG_NAMES)
      await prisma.featureFlag.upsert({
        where: { name },
        update: { is_enabled: states[name] ?? false },
        create: { name, description: `test ${name}`, is_enabled: states[name] ?? false },
      });
    invalidateFlagCache();
  }

  afterEach(async () => {
    await prisma.featureFlag.deleteMany({ where: { name: { in: FLAG_NAMES } } });
    invalidateFlagCache();
  });

  async function makePoll(channelId: string) {
    const poll = await prisma.poll.create({
      data: {
        event_id: DEFAULT_EVENT_ID,
        title: 'Any%',
        ends_at: new Date(Date.now() + 3_600_000),
        channel_id: channelId,
        options: {
          create: [
            { label: 'A', votes_cents: 500 },
            { label: 'B', votes_cents: 0 },
          ],
        },
      },
      include: { options: true },
    });
    polls.push(poll.id);
    return poll;
  }

  /** The plan as the donor client computes it: the same shared rule, live votes. */
  function clientPlan(input: {
    channel: { id: string; event_id: string };
    poll: Awaited<ReturnType<typeof makePoll>>;
    comment_present: boolean;
    flags: { 'auto-poll-pick': boolean; 'auto-poll-pick-with-comment': boolean };
  }) {
    return planPledge({
      pledge_amount_cents: 1000,
      selections: [],
      available_wallet_cents: null,
      auto_poll_pick: planAutoPollPick({
        pledge_amount_cents: 1000,
        has_poll_selection: false,
        comment_present: input.comment_present,
        flags: input.flags,
        polls: [input.poll],
        channel: input.channel,
      }),
    });
  }

  it('accepts the client-computed plan unchanged and fixes the pick in an auto item', async () => {
    await setFlags({ 'auto-poll-pick': true });
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const poll = await makePoll(channel.id);
    const plan = clientPlan({
      channel,
      poll,
      comment_present: false,
      flags: { 'auto-poll-pick': true, 'auto-poll-pick-with-comment': false },
    });
    // The tie limit only: $5 ties the leader, the rest of the $10 Pool is not planned.
    expect(plan.auto_poll_pick).toMatchObject({
      poll_id: poll.id,
      option_id: poll.options[1]!.id,
      amount_cents: 500,
    });
    const draft_id = crypto.randomUUID();
    drafts.push(draft_id);
    const result = await createPledge({
      draft_id,
      pledge_amount_cents: 1000,
      items: [],
      channel_id: channel.id,
      plan,
    });
    expect(result).toMatchObject({
      format: 'POOLED',
      plan: {
        auto_poll_pick: {
          poll_id: poll.id,
          option_id: poll.options[1]!.id,
          amount_cents: 500,
          label: 'B',
          poll_title: 'Any%',
        },
      },
    });
    expect(result.items).toMatchObject([
      {
        kind: 'POLL_VOTE',
        target_id: poll.options[1]!.id,
        poll_id: poll.id,
        amount_cents: 500,
        source: 'auto',
      },
    ]);
  });

  it('rejects a stale shown pick with the corrected review and stores nothing', async () => {
    await setFlags({ 'auto-poll-pick': true });
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const poll = await makePoll(channel.id);
    const plan = clientPlan({
      channel,
      poll,
      comment_present: false,
      flags: { 'auto-poll-pick': true, 'auto-poll-pick-with-comment': false },
    });
    const stale = {
      ...plan,
      auto_poll_pick: { ...plan.auto_poll_pick!, amount_cents: 38 },
    };
    const draft_id = crypto.randomUUID();
    drafts.push(draft_id);
    await expect(
      createPledge({
        draft_id,
        pledge_amount_cents: 1000,
        items: [],
        channel_id: channel.id,
        plan: stale,
      }),
    ).rejects.toMatchObject({
      status: 409,
      plan: { auto_poll_pick: { option_id: poll.options[1]!.id, amount_cents: 500 } },
    });
    expect(await prisma.pendingPledge.count({ where: { draft_id } })).toBe(0);
  });

  it('plans no pick while the flags are off', async () => {
    await setFlags({});
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const poll = await makePoll(channel.id);
    const plan = clientPlan({
      channel,
      poll,
      comment_present: false,
      flags: { 'auto-poll-pick': false, 'auto-poll-pick-with-comment': true },
    });
    expect(plan.auto_poll_pick).toBeNull();
    const draft_id = crypto.randomUUID();
    drafts.push(draft_id);
    const result = await createPledge({
      draft_id,
      pledge_amount_cents: 1000,
      items: [],
      channel_id: channel.id,
      plan,
    });
    expect(result).toMatchObject({ plan: { auto_poll_pick: null } });
    expect(result.items).toEqual([]);
  });

  it('a comment turns the pick off unless auto-poll-pick-with-comment is on', async () => {
    await setFlags({ 'auto-poll-pick': true });
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const poll = await makePoll(channel.id);
    const commented = clientPlan({
      channel,
      poll,
      comment_present: true,
      flags: { 'auto-poll-pick': true, 'auto-poll-pick-with-comment': false },
    });
    expect(commented.auto_poll_pick).toBeNull();
    const draft_id = crypto.randomUUID();
    drafts.push(draft_id);
    const off = await createPledge({
      draft_id,
      pledge_amount_cents: 1000,
      items: [],
      channel_id: channel.id,
      comment: "runner's choice",
      plan: commented,
    });
    expect(off).toMatchObject({ plan: { auto_poll_pick: null } });
    expect(off.items).toEqual([]);

    await setFlags({ 'auto-poll-pick': true, 'auto-poll-pick-with-comment': true });
    const withComment = clientPlan({
      channel,
      poll,
      comment_present: true,
      flags: { 'auto-poll-pick': true, 'auto-poll-pick-with-comment': true },
    });
    expect(withComment.auto_poll_pick).toMatchObject({ amount_cents: 500 });
    const secondDraft = crypto.randomUUID();
    drafts.push(secondDraft);
    const on = await createPledge({
      draft_id: secondDraft,
      pledge_amount_cents: 1000,
      items: [],
      channel_id: channel.id,
      comment: "runner's choice",
      plan: withComment,
    });
    expect(on).toMatchObject({ plan: { auto_poll_pick: { amount_cents: 500 } } });
    expect(on.items).toMatchObject([{ source: 'auto', amount_cents: 500 }]);
  });

  it('keeps the removed pick in the plan but creates no item (#516 ✕)', async () => {
    await setFlags({ 'auto-poll-pick': true });
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const poll = await makePoll(channel.id);
    const auto_opt_out = { poll: true, target: false };
    const plan = planPledge({
      pledge_amount_cents: 1000,
      selections: [],
      available_wallet_cents: null,
      auto_opt_out,
      auto_poll_pick: planAutoPollPick({
        pledge_amount_cents: 1000,
        has_poll_selection: false,
        comment_present: false,
        flags: { 'auto-poll-pick': true, 'auto-poll-pick-with-comment': false },
        polls: [poll],
        channel,
      }),
    });
    const draft_id = crypto.randomUUID();
    drafts.push(draft_id);
    const result = await createPledge({
      draft_id,
      pledge_amount_cents: 1000,
      items: [],
      channel_id: channel.id,
      auto_opt_out,
      plan,
    });
    // The plan still names what the ✕ removed (the review's undo needs the
    // amount), but the removed money records nothing.
    expect(result).toMatchObject({ plan: { auto_poll_pick: { amount_cents: 500 } } });
    expect(result.items).toEqual([]);
  });
});
