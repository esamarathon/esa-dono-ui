import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Executor } from '../../scripts/simulator/executor.js';
import type { Catalog, DecisionEntry } from '../../scripts/simulator/types.js';

const baseUrl = 'http://simulator.test';
const catalog: Catalog = {
  channels: ['channel'],
  rewards: ['reward', 'reward2'],
  polls: [{ pollRef: 'poll', options: ['option'] }],
  targets: ['target'],
  auctions: [],
  resolve: {
    channel: 'channel-id',
    reward: 'reward-id',
    reward2: 'reward2-id',
    poll: 'poll-id',
    option: 'option-id',
    target: 'target-id',
  },
  channelOf: {},
  pledgeableRewards: ['reward', 'reward2'],
  rewardCostCents: { reward: 100, reward2: 200 },
  rewardType: { reward: 'DIGITAL', reward2: 'CUSTOM' },
  rewardCustomLabel: { reward: null, reward2: 'Your game pick' },
  rewardVariants: { reward: [], reward2: [] },
};

function decision(
  action: DecisionEntry['action'],
  overrides: Partial<DecisionEntry> = {},
): DecisionEntry {
  return { seq: 7, delayMs: 0, actor: { donorRef: 'donor1' }, action, params: {}, ...overrides };
}

function response(body: unknown = {}, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function pledge(): DecisionEntry {
  return decision('PLEDGE_CHECKOUT', {
    targetRef: { channelRef: 'channel' },
    items: [{ kind: 'TARGET', targetRef: 'target', amountCents: 500 }],
  });
}

const fetchMock = vi.fn<typeof fetch>();
let executor: Executor;

async function fund(): Promise<void> {
  fetchMock.mockResolvedValueOnce(response({ token: 'token1' }));
  await executor.execute(decision('DONATE', { params: { amountCents: 5000 } }));
  fetchMock.mockClear();
}

function preparePledge(
  state: unknown = { format: 'POOLED', status: 'FULFILLED' },
  reward = false,
  postStatus = 200,
) {
  fetchMock.mockResolvedValueOnce(response({ balance_remaining: 5000 }));
  if (reward)
    fetchMock.mockResolvedValueOnce(
      response([{ id: 'reward-id', cost_cents: 100, type: 'DIGITAL' }]),
    );
  fetchMock.mockResolvedValueOnce(
    response({ pledge_token: 'confirmed', new_money_cents: 0 }, postStatus),
  );
  if (postStatus === 200) fetchMock.mockResolvedValueOnce(response(state));
}

function expectPost(
  path: string,
  body: Record<string, unknown>,
  authorization = 'Bearer token1',
): void {
  if (path !== '/api/pledge') expect(fetchMock).toHaveBeenCalledTimes(1);
  const call = fetchMock.mock.calls.find(
    ([url, init]) => url === `${baseUrl}${path}` && init?.method === 'POST',
  )!;
  expect(call).toBeDefined();
  expect(call[0]).toBe(`${baseUrl}${path}`);
  expect(call[1]).toMatchObject({
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: authorization },
  });
  const sentBody = call[1]?.body;
  if (typeof sentBody !== 'string') throw new Error('Expected a JSON string body');
  if (path === '/api/pledge') {
    expect(JSON.parse(sentBody)).toMatchObject(body);
    expect(JSON.parse(sentBody)).toMatchObject({
      pledge_amount_cents: expect.any(Number),
      draft_id: expect.any(String),
      plan: expect.any(Object),
    });
  } else expect(JSON.parse(sentBody)).toEqual(body);
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  executor = new Executor({ baseUrl, adminKey: 'admin-secret', runId: 'run1', catalog });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Simulator Executor', () => {
  it('sends the picked variant on claims and pledge lines (#67)', async () => {
    executor = new Executor({
      baseUrl,
      adminKey: 'admin-secret',
      runId: 'run1',
      catalog: {
        ...catalog,
        rewardVariants: { reward: ['rewardv1'], reward2: [] },
        resolve: { ...catalog.resolve, rewardv1: 'rewardv1-id' },
      },
    });
    await fund();

    await executor.execute(
      decision('CLAIM_REWARD', {
        targetRef: { rewardRef: 'reward', variantRef: 'rewardv1', channelRef: 'channel' },
        params: { quantity: 2 },
      }),
    );
    expectPost('/api/rewards/reward-id/claim', {
      channel_id: 'channel-id',
      claim_data: {},
      quantity: 2,
      variant_id: 'rewardv1-id',
    });
    fetchMock.mockClear();

    fetchMock
      .mockResolvedValueOnce(response({ balance_remaining: 5000 }))
      .mockResolvedValueOnce(response([{ id: 'reward-id', cost_cents: 100, type: 'DIGITAL' }]))
      .mockResolvedValueOnce(
        response({ pledge_token: 'confirmed', format: 'POOLED', new_money_cents: 0 }),
      )
      .mockResolvedValueOnce(response({ format: 'POOLED', status: 'FULFILLED' }));
    await executor.execute(
      decision('PLEDGE_CHECKOUT', {
        targetRef: { channelRef: 'channel' },
        params: { pledgeAmountCents: 500 },
        items: [
          {
            kind: 'REWARD',
            rewardRef: 'reward',
            variantRef: 'rewardv1',
            amountCents: 100,
            quantity: 2,
          },
        ],
      }),
    );
    const post = fetchMock.mock.calls.find(([url]) => url === `${baseUrl}/api/pledge`);
    expect(post).toBeDefined();
    expect(JSON.parse(post![1]!.body as string)).toMatchObject({
      items: [
        {
          kind: 'REWARD',
          target_id: 'reward-id',
          variant_id: 'rewardv1-id',
          amount_cents: 100,
          quantity: 2,
        },
      ],
    });
  });

  it('maps every v2 cart line, per-unit reward amounts, quantities, channel and metadata', async () => {
    await fund();
    fetchMock
      .mockResolvedValueOnce(response({ balance_remaining: 5000 }))
      .mockResolvedValueOnce(
        response([
          { id: 'reward-id', cost_cents: 100, type: 'DIGITAL' },
          { id: 'reward2-id', cost_cents: 200, type: 'DIGITAL' },
        ]),
      )
      .mockResolvedValueOnce(
        response({ pledge_token: 'confirmed', format: 'POOLED', new_money_cents: 0 }),
      )
      .mockResolvedValueOnce(response({ format: 'POOLED', status: 'FULFILLED' }));

    const outcome = await executor.execute(
      decision('PLEDGE_CHECKOUT', {
        targetRef: { channelRef: 'channel' },
        params: {
          pledgeAmountCents: 1000,
          comment: 'Go runners!',
          displayName: 'Visible Donor',
          itemKind: 'TARGET',
          amountCents: 9999,
        },
        items: [
          { kind: 'REWARD', rewardRef: 'reward', amountCents: 100, quantity: 3 },
          { kind: 'POLL_VOTE', pollRef: 'poll', optionRef: 'option', amountCents: 200 },
          { kind: 'TARGET', targetRef: 'target', amountCents: 500 },
          { kind: 'REWARD', rewardRef: 'reward2', amountCents: 200, quantity: 2 },
        ],
      }),
    );

    const post = fetchMock.mock.calls.find(([url]) => url === `${baseUrl}/api/pledge`);
    expect(post).toBeDefined();
    expect(JSON.parse(post![1]!.body as string)).toMatchObject({
      pledge_amount_cents: 1000,
      draft_id: expect.any(String),
      plan: {
        usage_cents: { reward: 700, poll: 200, target: 500 },
        wallet_applied_cents: 1000,
        new_money_cents: 0,
        top_up_rows: [
          { selection_index: 1, amount_cents: 800 },
          { selection_index: 2, amount_cents: 500 },
        ],
      },
      channel_id: 'channel-id',
      comment: 'Go runners!',
      display_name: 'Visible Donor',
      items: [
        { kind: 'REWARD', target_id: 'reward-id', amount_cents: 100, quantity: 3 },
        { kind: 'POLL_VOTE', target_id: 'option-id', poll_id: 'poll-id', amount_cents: 200 },
        { kind: 'TARGET', target_id: 'target-id', amount_cents: 500 },
        { kind: 'REWARD', target_id: 'reward2-id', amount_cents: 200, quantity: 2 },
      ],
    });
    expect(outcome).toMatchObject({
      seq: 7,
      action: 'PLEDGE_CHECKOUT',
      status: 200,
      accepted: true,
    });
    expect(outcome.latencyMs).toBeGreaterThanOrEqual(0);
    expect(outcome.note).toBeUndefined();
  });

  it.each([
    { kind: 'REWARD', item: { kind: 'REWARD', target_id: 'reward-id', amount_cents: 100 } },
    {
      kind: 'POLL_VOTE',
      item: { kind: 'POLL_VOTE', target_id: 'option-id', poll_id: 'poll-id', amount_cents: 100 },
    },
    { kind: 'TARGET', item: { kind: 'TARGET', target_id: 'target-id', amount_cents: 100 } },
  ])('replays a v1 $kind pledge without items or metadata', async ({ kind, item }) => {
    await fund();
    preparePledge(undefined, kind === 'REWARD');
    const outcome = await executor.execute(
      decision('PLEDGE_CHECKOUT', {
        targetRef: {
          channelRef: 'channel',
          rewardRef: 'reward',
          pollRef: 'poll',
          optionRef: 'option',
          targetRef: 'target',
        },
        params: { itemKind: kind, amountCents: 100 },
      }),
    );
    expectPost('/api/pledge', { channel_id: 'channel-id', items: [item] });
    expect(outcome.accepted).toBe(true);
  });

  it('does not fall back to v1 when an empty v2 items array is present', async () => {
    await fund();
    preparePledge(undefined, false, 400);
    await executor.execute(
      decision('PLEDGE_CHECKOUT', {
        targetRef: { channelRef: 'channel', targetRef: 'target' },
        params: { itemKind: 'TARGET', amountCents: 500 },
        items: [],
      }),
    );
    expectPost('/api/pledge', { channel_id: 'channel-id', items: [] });
  });

  it('uses displayName for donations, falls back to donorRef, and updates repeat donation tokens', async () => {
    fetchMock.mockResolvedValueOnce(response({ token: 'token1' }));
    const first = await executor.execute(
      decision('DONATE', {
        params: {
          amountCents: 1000,
          displayName: 'Visible Donor',
          comment: 'Hello',
          channelRef: 'channel',
        },
      }),
    );
    expect(first).toMatchObject({ status: 200, accepted: true });
    expectPost(
      '/api/admin/simulate-donation',
      {
        email: 'sim-run1+donor1@demo.test',
        donor_name: 'Visible Donor',
        amount_cents: 1000,
        comment: 'Hello',
        channel_id: 'channel-id',
        send_email: false,
      },
      'Bearer key_admin_admin-secret',
    );

    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(response());
    await executor.execute(decision('CLAIM_REWARD', { targetRef: { rewardRef: 'reward' } }));
    expectPost('/api/rewards/reward-id/claim', { claim_data: {}, quantity: 1 });

    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(response({ token: 'token2' }));
    await executor.execute(decision('DONATE', { params: { amountCents: 2000 } }));
    expectPost(
      '/api/admin/simulate-donation',
      {
        email: 'sim-run1+donor1@demo.test',
        donor_name: 'donor1',
        amount_cents: 2000,
        channel_id: null,
        send_email: false,
      },
      'Bearer key_admin_admin-secret',
    );

    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(response());
    await executor.execute(decision('CLAIM_REWARD', { targetRef: { rewardRef: 'reward' } }));
    expectPost('/api/rewards/reward-id/claim', { claim_data: {}, quantity: 1 }, 'Bearer token2');
  });

  it.each([
    {
      entry: decision('CLAIM_REWARD', {
        targetRef: { rewardRef: 'reward', channelRef: 'channel' },
      }),
      path: '/api/rewards/reward-id/claim',
      body: { claim_data: {}, quantity: 1 },
    },
    {
      entry: decision('VOTE_POLL', {
        targetRef: { pollRef: 'poll', optionRef: 'option', channelRef: 'channel' },
        params: { amountCents: 300 },
      }),
      path: '/api/polls/poll-id/vote',
      body: { poll_option_id: 'option-id', amount_cents: 300 },
    },
    {
      entry: decision('CONTRIBUTE_TARGET', {
        targetRef: { targetRef: 'target', channelRef: 'channel' },
        params: { amountCents: 400 },
      }),
      path: '/api/targets/target-id/contribute',
      body: { amount_cents: 400 },
    },
  ])(
    'sends the decision Channel with a direct $entry.action spend',
    async ({ entry, path, body }) => {
      await fund();
      fetchMock.mockResolvedValueOnce(response());
      await executor.execute(entry);
      expectPost(path, { channel_id: 'channel-id', ...body });
    },
  );

  it.each([undefined, 4])('forwards direct reward quantity %s (default 1)', async (quantity) => {
    await fund();
    fetchMock.mockResolvedValueOnce(response());
    const outcome = await executor.execute(
      decision('CLAIM_REWARD', {
        targetRef: { rewardRef: 'reward' },
        params: quantity === undefined ? {} : { quantity },
      }),
    );
    expectPost('/api/rewards/reward-id/claim', { claim_data: {}, quantity: quantity ?? 1 });
    expect(outcome).toMatchObject({ status: 200, accepted: true });
  });

  it.each([
    { format: 'POOLED', status: 'OPEN' },
    { format: 'LEGACY', status: 'FULFILLED' },
    { format: 'POOLED', status: 'CANCELLED' },
    { status: 'FULFILLED' },
  ])('checks actual fulfillment state %j', async (body) => {
    await fund();
    preparePledge(body);
    const outcome = await executor.execute(pledge());
    expectPost('/api/pledge', {
      channel_id: 'channel-id',
      items: [{ kind: 'TARGET', target_id: 'target-id', amount_cents: 500 }],
    });
    expect(outcome).toMatchObject({ status: 200, accepted: false });
    expect(outcome.note).toContain('pledge not fulfilled');
  });

  it('pays a cash-funded pledge through admin intake, like a completed checkout', async () => {
    await fund();
    fetchMock.mockResolvedValueOnce(response({ balance_remaining: 0 }));
    fetchMock.mockResolvedValueOnce(
      response({ pledge_token: 'confirmed', status: 'OPEN', new_money_cents: 700 }),
    );
    fetchMock.mockResolvedValueOnce(response({ success: true }));
    fetchMock.mockResolvedValueOnce(response({ format: 'POOLED', status: 'FULFILLED' }));
    const outcome = await executor.execute(pledge());
    const payment = fetchMock.mock.calls.find(
      ([url]) => url === `${baseUrl}/api/admin/simulate-donation`,
    )!;
    expect(payment[1]?.headers).toMatchObject({ Authorization: 'Bearer key_admin_admin-secret' });
    expect(JSON.parse(payment[1]?.body as string)).toEqual({
      email: expect.stringContaining('donor1'),
      donor_name: 'donor1',
      amount_cents: 700,
      pledge_token: 'confirmed',
      send_email: false,
    });
    expect(outcome).toMatchObject({ status: 200, accepted: true });
  });

  it('reports a failed pledge payment', async () => {
    await fund();
    fetchMock.mockResolvedValueOnce(response({ balance_remaining: 0 }));
    fetchMock.mockResolvedValueOnce(
      response({ pledge_token: 'confirmed', status: 'OPEN', new_money_cents: 700 }),
    );
    fetchMock.mockResolvedValueOnce(response({ error: 'Payment differs' }, 409));
    const outcome = await executor.execute(pledge());
    expect(outcome).toMatchObject({ status: 409, accepted: false });
    expect(outcome.note).toContain('pledge payment failed');
  });

  it('confirms the corrected review when the server recomputes the plan', async () => {
    await fund();
    const correctedPlan = {
      pledge_amount_cents: 100,
      selections: [],
      usage_cents: { target: 100 },
    };
    const correctedItems = [{ kind: 'TARGET', target_id: 'target-id', amount_cents: 100 }];
    fetchMock.mockResolvedValueOnce(response({ balance_remaining: 5000 }));
    fetchMock.mockResolvedValueOnce(
      response(
        {
          error: 'The pledge plan changed. Confirm the corrected review.',
          plan: correctedPlan,
          items: correctedItems,
        },
        409,
      ),
    );
    fetchMock.mockResolvedValueOnce(
      response({ pledge_token: 'confirmed', status: 'OPEN', new_money_cents: 0 }),
    );
    fetchMock.mockResolvedValueOnce(response({ format: 'POOLED', status: 'FULFILLED' }));
    const outcome = await executor.execute(pledge());
    expect(outcome).toMatchObject({ status: 200, accepted: true });
    expect(outcome.note).toContain('plan corrected by review');
    const posts = fetchMock.mock.calls.filter(
      ([url, init]) => url === `${baseUrl}/api/pledge` && init?.method === 'POST',
    );
    expect(posts).toHaveLength(2);
    const confirmed = JSON.parse(posts[1]![1]!.body as string);
    expect(confirmed).toMatchObject({ plan: correctedPlan, items: correctedItems });
  });

  it('rejects a 409 review that carries no corrected plan', async () => {
    await fund();
    fetchMock.mockResolvedValueOnce(response({ balance_remaining: 5000 }));
    fetchMock.mockResolvedValueOnce(response({ error: 'The pledge plan changed.' }, 409));
    const outcome = await executor.execute(pledge());
    expect(outcome).toMatchObject({ status: 409, accepted: false });
    expect(outcome.note).toContain('no corrected plan');
  });

  const actions: DecisionEntry[] = [
    decision('DONATE', { params: { amountCents: 500 } }),
    decision('CLAIM_REWARD', { targetRef: { rewardRef: 'reward' } }),
    pledge(),
  ];

  it.each(actions)('reports HTTP failures for $action', async (entry) => {
    await fund();
    fetchMock.mockResolvedValueOnce(new Response('Service unavailable', { status: 503 }));
    const outcome = await executor.execute(entry);
    expect(outcome).toMatchObject({
      seq: entry.seq,
      action: entry.action,
      status: 503,
      accepted: false,
    });
    expect(outcome.note).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(actions)('reports network errors for $action', async (entry) => {
    await fund();
    fetchMock.mockRejectedValueOnce(new Error('connection refused'));
    const outcome = await executor.execute(entry);
    expect(outcome).toMatchObject({
      seq: entry.seq,
      action: entry.action,
      status: 0,
      accepted: false,
      note: 'executor error: connection refused',
    });
    expect(outcome.latencyMs).toBeGreaterThanOrEqual(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(actions.filter((entry) => entry.action !== 'DONATE'))(
    'requires a prior donation token for $action',
    async (entry) => {
      const outcome = await executor.execute(entry);
      expect(outcome).toMatchObject({
        status: 0,
        accepted: false,
        note: 'donor donor1 has no token yet (no prior donation)',
      });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('sends a claim answer for a labeled CUSTOM reward on a direct claim (#78)', async () => {
    await fund();
    fetchMock.mockResolvedValueOnce(response());
    await executor.execute(decision('CLAIM_REWARD', { targetRef: { rewardRef: 'reward2' } }));
    expectPost('/api/rewards/reward2-id/claim', {
      claim_data: { data: 'Simulated pick' },
      quantity: 1,
    });
  });

  it('carries the claim answer on pledge reward items for labeled CUSTOM rewards (#78)', async () => {
    await fund();
    fetchMock.mockResolvedValueOnce(response({ balance_remaining: 5000 }));
    fetchMock.mockResolvedValueOnce(
      response([{ id: 'reward2-id', cost_cents: 200, type: 'CUSTOM' }]),
    );
    fetchMock.mockResolvedValueOnce(response({ pledge_token: 'confirmed', new_money_cents: 0 }));
    fetchMock.mockResolvedValueOnce(response({ format: 'POOLED', status: 'FULFILLED' }));
    await executor.execute(
      decision('PLEDGE_CHECKOUT', {
        targetRef: { channelRef: 'channel' },
        items: [{ kind: 'REWARD', rewardRef: 'reward2', amountCents: 200, quantity: 1 }],
      }),
    );
    expectPost('/api/pledge', {
      channel_id: 'channel-id',
      items: [
        {
          kind: 'REWARD',
          target_id: 'reward2-id',
          amount_cents: 200,
          quantity: 1,
          data: { data: 'Simulated pick' },
        },
      ],
    });
  });
});
