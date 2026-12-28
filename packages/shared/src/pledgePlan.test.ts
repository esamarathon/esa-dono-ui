import { describe, expect, it } from 'vitest';
import { isDeepStrictEqual } from 'node:util';
import { parsePledgePlan, planPledge } from './pledgePlan.js';

describe('shared pledge plan', () => {
  it('requires validated reward types, rather than treating an unknown type as digital', () => {
    expect(() =>
      planPledge({
        pledge_amount_cents: 1000,
        available_wallet_cents: 1000,
        selections: [
          {
            kind: 'REWARD',
            target_id: 'physical?',
            amount_cents: 500,
            unit_price_cents: 500,
            insertion_order: 0,
          },
        ],
      }),
    ).toThrow('reward_type');
  });
  it.each([
    { available: null, wallet: 0, cash: 1000 },
    { available: 975, wallet: 950, cash: 50 },
    { available: 1000, wallet: 1000, cash: 0 },
    { available: 400, wallet: 400, cash: 600 },
  ])('plans wallet $available as $wallet credit and $cash cash', ({ available, wallet, cash }) => {
    expect(
      planPledge({ pledge_amount_cents: 1000, selections: [], available_wallet_cents: available }),
    ).toMatchObject({
      wallet_applied_cents: wallet,
      new_money_cents: cash,
      requires_shipping: false,
      top_up_rows: [],
    });
  });

  it('locks validated physical prices and keeps their whole cost in new money', () => {
    const plan = planPledge({
      pledge_amount_cents: 1000,
      available_wallet_cents: 1000,
      selections: [
        {
          kind: 'REWARD',
          target_id: 'shirt',
          amount_cents: 1,
          quantity: 2,
          unit_price_cents: 300,
          reward_type: 'PHYSICAL',
          insertion_order: 0,
        },
      ],
    });
    expect(plan).toMatchObject({
      usage_cents: { reward: 600, poll: 0, target: 0 },
      wallet_applied_cents: 400,
      new_money_cents: 600,
      requires_shipping: true,
    });
    expect(plan.selections[0]).toMatchObject({
      amount_cents: 600,
      unit_price_cents: 300,
      reward_type: 'PHYSICAL',
      quantity: 2,
    });
  });

  it('breaks equal remainder ties by insertion order, not target id or array position', () => {
    expect(
      planPledge({
        pledge_amount_cents: 301,
        available_wallet_cents: null,
        selections: [
          { kind: 'TARGET', target_id: 'a', amount_cents: 100, insertion_order: 2 },
          { kind: 'TARGET', target_id: 'z', amount_cents: 100, insertion_order: 1 },
          { kind: 'TARGET', target_id: 'b', amount_cents: 100, insertion_order: 3 },
        ],
      }).top_up_rows,
    ).toEqual([{ selection_index: 1, amount_cents: 1 }]);
  });

  it('returns three separate overages without topping up an overdrawn Pool', () => {
    const plan = planPledge({
      pledge_amount_cents: 100,
      available_wallet_cents: 10000,
      selections: [
        {
          kind: 'REWARD',
          target_id: 'r',
          unit_price_cents: 200,
          reward_type: 'PHYSICAL',
          amount_cents: 200,
          insertion_order: 0,
        },
        { kind: 'POLL_VOTE', target_id: 'p', amount_cents: 300, insertion_order: 1 },
        { kind: 'TARGET', target_id: 'g', amount_cents: 400, insertion_order: 2 },
      ],
    });
    expect(plan.overage_cents).toEqual({ reward: 100, poll: 200, target: 300 });
    expect(plan.top_up_rows).toEqual([]);
    expect(plan.wallet_applied_cents).toBe(0);
  });

  it.each([0, 99, 100.5, NaN])('rejects donor selections of %s cents', (amount) => {
    expect(() =>
      planPledge({
        pledge_amount_cents: 1000,
        available_wallet_cents: null,
        selections: [{ kind: 'TARGET', target_id: 'g', amount_cents: amount, insertion_order: 0 }],
      }),
    ).toThrow('Selection amount');
  });

  it('uses exact products even when proportional multiplication exceeds Number precision', () => {
    expect(
      planPledge({
        pledge_amount_cents: 2147483647,
        available_wallet_cents: null,
        selections: [
          { kind: 'TARGET', target_id: 'g1', amount_cents: 100000000, insertion_order: 0 },
          { kind: 'TARGET', target_id: 'g2', amount_cents: 200000000, insertion_order: 1 },
        ],
      }).top_up_rows,
    ).toEqual([
      { selection_index: 0, amount_cents: 615827882 },
      { selection_index: 1, amount_cents: 1231655765 },
    ]);
  });

  it('backs three independent $10 Pools and allocates polls as one flat weighted set', () => {
    const plan = planPledge({
      pledge_amount_cents: 1000,
      available_wallet_cents: null,
      selections: [
        {
          kind: 'REWARD',
          target_id: 'reward',
          amount_cents: 1000,
          unit_price_cents: 1000,
          reward_type: 'DIGITAL',
          insertion_order: 0,
        },
        {
          kind: 'POLL_VOTE',
          target_id: 'a',
          poll_id: 'first',
          amount_cents: 100,
          insertion_order: 1,
        },
        {
          kind: 'POLL_VOTE',
          target_id: 'b',
          poll_id: 'first',
          amount_cents: 200,
          insertion_order: 2,
        },
        {
          kind: 'POLL_VOTE',
          target_id: 'c',
          poll_id: 'second',
          amount_cents: 300,
          insertion_order: 3,
        },
        { kind: 'TARGET', target_id: 'target', amount_cents: 100, insertion_order: 4 },
      ],
    });
    expect(plan.usage_cents).toEqual({ reward: 1000, poll: 600, target: 100 });
    expect(plan.overage_cents).toEqual({ reward: 0, poll: 0, target: 0 });
    // $4 remainder weighted 1:2:3 gives 67, 133, 200 cents, not a split by poll.
    expect(plan.top_up_rows).toEqual([
      { selection_index: 1, amount_cents: 67 },
      { selection_index: 2, amount_cents: 133 },
      { selection_index: 3, amount_cents: 200 },
      { selection_index: 4, amount_cents: 900 },
    ]);
    expect(plan.wallet_applied_cents).toBe(0);
    expect(plan.new_money_cents).toBe(1000);
    expect(plan.requires_shipping).toBe(false);
  });
});

describe('auto-allocation opt-out (#516)', () => {
  const selections = [
    {
      kind: 'POLL_VOTE' as const,
      target_id: 'a',
      poll_id: 'p',
      amount_cents: 100,
      insertion_order: 0,
    },
    {
      kind: 'POLL_VOTE' as const,
      target_id: 'b',
      poll_id: 'p',
      amount_cents: 100,
      insertion_order: 1,
    },
    { kind: 'TARGET' as const, target_id: 'g1', amount_cents: 100, insertion_order: 2 },
    { kind: 'TARGET' as const, target_id: 'g2', amount_cents: 100, insertion_order: 3 },
  ];
  const base = {
    pledge_amount_cents: 3000,
    selections,
    available_wallet_cents: null,
  };

  it('carries one yes/no opt-out per category on the plan, both false by default', () => {
    expect(planPledge(base).auto_opt_out).toEqual({ poll: false, target: false });
    expect(planPledge({ ...base, auto_opt_out: { poll: true } }).auto_opt_out).toEqual({
      poll: true,
      target: false,
    });
  });

  it('skips top-ups for the opted-out category only; the typed amounts stay', () => {
    expect(
      planPledge({ ...base, auto_opt_out: { poll: true, target: false } }).top_up_rows,
    ).toEqual([
      { selection_index: 2, amount_cents: 1400 },
      { selection_index: 3, amount_cents: 1400 },
    ]);
    expect(
      planPledge({ ...base, auto_opt_out: { poll: false, target: true } }).top_up_rows,
    ).toEqual([
      { selection_index: 0, amount_cents: 1400 },
      { selection_index: 1, amount_cents: 1400 },
    ]);
    expect(planPledge({ ...base, auto_opt_out: { poll: true, target: true } }).top_up_rows).toEqual(
      [],
    );
    const opted = planPledge({ ...base, auto_opt_out: { poll: true, target: true } });
    expect(opted.usage_cents).toEqual({ reward: 0, poll: 200, target: 200 });
    expect(opted.overage_cents).toEqual({ reward: 0, poll: 0, target: 0 });
  });

  it('keeps the removal across amount and pick changes: no top-ups reappear', () => {
    const changed = {
      pledge_amount_cents: 5000,
      available_wallet_cents: null,
      auto_opt_out: { poll: true, target: false },
      selections: [
        {
          kind: 'POLL_VOTE' as const,
          target_id: 'a',
          poll_id: 'p',
          amount_cents: 500,
          insertion_order: 0,
        },
        { kind: 'TARGET' as const, target_id: 'g1', amount_cents: 500, insertion_order: 1 },
      ],
    };
    expect(planPledge(changed).top_up_rows).toEqual([{ selection_index: 1, amount_cents: 4500 }]);
  });

  it('client and server plans compare exactly, and the opt-out changes the comparison', () => {
    const shown = planPledge({ ...base, auto_opt_out: { poll: true, target: false } });
    const confirmed = planPledge({ ...base, auto_opt_out: { poll: true, target: false } });
    expect(isDeepStrictEqual(shown, confirmed)).toBe(true);
    // A plan without the removal never matches one with it: createPledge's
    // exact comparison rejects the stale review.
    expect(isDeepStrictEqual(shown, planPledge(base))).toBe(false);
    expect(
      isDeepStrictEqual(
        shown,
        planPledge({ ...base, auto_opt_out: { poll: false, target: true } }),
      ),
    ).toBe(false);
  });

  it('parses stored plans with their defaults: older plans read as both false', () => {
    const plan = planPledge({ ...base, auto_opt_out: { poll: false, target: true } });
    expect(parsePledgePlan(JSON.stringify(plan)).auto_opt_out).toEqual({
      poll: false,
      target: true,
    });
    const before = { ...plan } as Record<string, unknown>;
    delete before.auto_opt_out;
    expect(parsePledgePlan(JSON.stringify(before)).auto_opt_out).toEqual({
      poll: false,
      target: false,
    });
  });
});

describe('the automatic poll pick has its own place in the plan (#585)', () => {
  const pick = {
    poll_id: 'p1',
    option_id: 'o2',
    amount_cents: 37,
    label: 'Option b',
    poll_title: 'Poll one',
  };
  const withPick = {
    pledge_amount_cents: 1000,
    selections: [],
    available_wallet_cents: null,
    auto_poll_pick: pick,
  };

  it('is stored verbatim and never counted as a selection, usage or top-up', () => {
    const plan = planPledge(withPick);
    expect(plan.auto_poll_pick).toEqual(pick);
    expect(plan.selections).toEqual([]);
    expect(plan.top_up_rows).toEqual([]);
    expect(plan.usage_cents).toEqual({ reward: 0, poll: 0, target: 0 });
    expect(plan.overage_cents).toEqual({ reward: 0, poll: 0, target: 0 });
  });

  it('exempts the tie gap from the $1 selection minimum', () => {
    expect(planPledge(withPick).auto_poll_pick!.amount_cents).toBe(37);
  });

  it('client and server plans compare exactly while both compute the same pick', () => {
    const shown = planPledge(withPick);
    expect(isDeepStrictEqual(shown, planPledge(withPick))).toBe(true);
    // A changed pick is a changed plan: createPledge's exact comparison rejects
    // the stale review and returns the corrected one.
    expect(
      isDeepStrictEqual(
        shown,
        planPledge({ ...withPick, auto_poll_pick: { ...pick, amount_cents: 38 } }),
      ),
    ).toBe(false);
    expect(isDeepStrictEqual(shown, planPledge({ ...withPick, auto_poll_pick: null }))).toBe(false);
  });

  it('parses stored plans with their defaults: older plans read as no pick', () => {
    expect(parsePledgePlan(JSON.stringify(planPledge(withPick))).auto_poll_pick).toEqual(pick);
    const before = { ...planPledge(withPick) } as Record<string, unknown>;
    delete before.auto_poll_pick;
    expect(parsePledgePlan(JSON.stringify(before))).toMatchObject({ auto_poll_pick: null });
  });
});
