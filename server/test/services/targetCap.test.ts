import crypto from 'node:crypto';
import { afterAll, afterEach, expect, it } from 'vitest';
import prisma from '../../lib/prisma.js';
import { contributeTargetSplitTx, contributeTargetTx } from '../../services/spend.js';
import { planTargetContinuation, type TargetAsk } from '@dono/shared';
import { fulfillTargetMoneyTx } from '../../services/targetAllocation.js';
import {
  createTestChannel,
  createWalletSpend,
  DEFAULT_EVENT_ID,
  ensureDefaultEvent,
} from '../helpers/fixtures.js';

const donors: string[] = [],
  donations: string[] = [],
  events: string[] = [],
  channels: string[] = [],
  targets: string[] = [];

async function walletDonor(balance: number) {
  const donor = await prisma.donor.create({
    data: { email: `${crypto.randomUUID()}@example.com`, balance_remaining: balance },
  });
  donors.push(donor.id);
  return donor;
}

async function target(target: number, current = 0, channelId: string | null = null) {
  const row = await prisma.fundTarget.create({
    data: {
      event_id: DEFAULT_EVENT_ID,
      title: `Target ${crypto.randomUUID()}`,
      target_cents: target,
      current_cents: current,
      channel_id: channelId,
    },
  });
  targets.push(row.id);
  return row;
}

function ask(targetId: string, donor: number, auto: number, order: number): TargetAsk {
  return { target_id: targetId, donor_cents: donor, auto_cents: auto, order };
}

const AUTO_TARGET_FALLBACK = 'auto-target-fallback';
async function setAutoTargetFallback(enabled: boolean) {
  await prisma.featureFlag.upsert({
    where: { name: AUTO_TARGET_FALLBACK },
    update: { is_enabled: enabled },
    create: { name: AUTO_TARGET_FALLBACK, is_enabled: enabled },
  });
}

afterEach(async () => {
  // The migration installs the flag enabled; never leak a test's toggle.
  await setAutoTargetFallback(true);
  await prisma.fundContribution.deleteMany({ where: { donor_id: { in: donors } } });
  await prisma.donation.deleteMany({ where: { id: { in: donations } } });
  await prisma.donor.deleteMany({ where: { id: { in: donors } } });
  await prisma.channelDefaultTarget.deleteMany({ where: { channel_id: { in: channels } } });
  await prisma.fundTarget.deleteMany({ where: { id: { in: targets } } });
  await prisma.channel.deleteMany({ where: { id: { in: channels } } });
  await prisma.event.deleteMany({ where: { id: { in: events } } });
  donors.length = donations.length = events.length = channels.length = targets.length = 0;
});
afterAll(() => prisma.$disconnect());

it('leaves a below-cap selection untouched', () => {
  const plan = planTargetContinuation([ask('a', 800, 200, 0)], { a: 1000 });
  expect(plan).toEqual({
    placements: [{ target_id: 'a', donor_cents: 800, auto_cents: 200 }],
    unplaced_cents: 0,
  });
});

it('opt-out (#516): a capped target\u2019s excess stops here and never moves onward', () => {
  const asks = [ask('a', 600, 0, 0), ask('b', 400, 0, 1)];
  const capacity = { a: 300, b: 1000 };
  // Today: the capped $300 excess continues to the donor\u2019s other pick.
  expect(planTargetContinuation(asks, capacity)).toEqual({
    placements: [
      { target_id: 'a', donor_cents: 300, auto_cents: 0 },
      { target_id: 'b', donor_cents: 400, auto_cents: 300 },
    ],
    unplaced_cents: 0,
  });
  // Opted out: only the typed amounts count and the excess leaves unplaced.
  expect(planTargetContinuation(asks, capacity, { auto_opt_out: true })).toEqual({
    placements: [
      { target_id: 'a', donor_cents: 300, auto_cents: 0 },
      { target_id: 'b', donor_cents: 400, auto_cents: 0 },
    ],
    unplaced_cents: 300,
  });
});

it('places an exactly-at-cap selection and continues an above-cap one in proportion', () => {
  expect(planTargetContinuation([ask('a', 100, 0, 0)], { a: 100 })).toEqual({
    placements: [{ target_id: 'a', donor_cents: 100, auto_cents: 0 }],
    unplaced_cents: 0,
  });
  const plan = planTargetContinuation([ask('a', 600, 0, 0), ask('b', 400, 0, 1)], {
    a: 300,
    b: 1000,
  });
  expect(plan.placements).toEqual([
    { target_id: 'a', donor_cents: 300, auto_cents: 0 },
    { target_id: 'b', donor_cents: 400, auto_cents: 300 },
  ]);
  expect(plan.unplaced_cents).toBe(0);
});

it('sends money no selection can take to the Default target list', () => {
  const plan = planTargetContinuation([ask('a', 1000, 0, 0)], { a: 250 });
  expect(plan.placements).toEqual([{ target_id: 'a', donor_cents: 250, auto_cents: 0 }]);
  expect(plan.unplaced_cents).toBe(750);
});

it('repeats the proportional pass until every selected target is full', () => {
  // A $900 selection capped at $100 frees $800 for B and C; B takes $200 and
  // the fixed point sends the rest to C, not a single-pass split that overshoots.
  const plan = planTargetContinuation(
    [ask('a', 900, 0, 0), ask('b', 50, 0, 1), ask('c', 50, 0, 2)],
    {
      a: 100,
      b: 200,
      c: 1000,
    },
  );
  expect(plan.placements).toEqual([
    { target_id: 'a', donor_cents: 100, auto_cents: 0 },
    { target_id: 'b', donor_cents: 50, auto_cents: 150 },
    { target_id: 'c', donor_cents: 50, auto_cents: 650 },
  ]);
  expect(plan.unplaced_cents).toBe(0);
});

it('skips a target whose remaining need is zero and keeps proportional ties in insertion order', () => {
  const plan = planTargetContinuation(
    [ask('full', 100, 0, 0), ask('b', 400, 0, 1), ask('c', 400, 0, 2)],
    { full: 0, b: 500, c: 500 },
  );
  // A full target contributes nothing; its $100 excess splits evenly.
  expect(plan.placements).toEqual([
    { target_id: 'full', donor_cents: 0, auto_cents: 0 },
    { target_id: 'b', donor_cents: 400, auto_cents: 50 },
    { target_id: 'c', donor_cents: 400, auto_cents: 50 },
  ]);
  const odd = planTargetContinuation(
    [ask('a', 701, 0, 0), ask('b', 150, 0, 1), ask('c', 150, 0, 2)],
    { a: 600, b: 1000, c: 1000 },
  );
  // $101 excess over equal weights: the largest-remainder cent follows order.
  expect(odd.placements).toEqual([
    { target_id: 'a', donor_cents: 600, auto_cents: 0 },
    { target_id: 'b', donor_cents: 150, auto_cents: 51 },
    { target_id: 'c', donor_cents: 150, auto_cents: 50 },
  ]);
});

it.each([700, 100, 900])(
  'a %i-cent contribution never takes a target past its target',
  async (cents) => {
    await ensureDefaultEvent(prisma);
    const wallet = await createWalletSpend(prisma);
    const donor = await walletDonor(1000);
    const row = await target(1000, 900);
    const result = await prisma.$transaction((tx) =>
      contributeTargetTx(tx, donor.id, row.id, cents, wallet),
    );
    const placed = Math.min(cents, 100);
    expect(result.cost).toBe(placed);
    expect(await prisma.fundTarget.findUnique({ where: { id: row.id } })).toMatchObject({
      current_cents: 900 + placed,
      is_complete: true,
    });
    expect(await prisma.fundContribution.findMany({ where: { target_id: row.id } })).toMatchObject([
      { amount_cents: placed, source: 'donor' },
    ]);
    expect(await prisma.donor.findUnique({ where: { id: donor.id } })).toMatchObject({
      balance_remaining: 1000 - placed,
    });
  },
);

it('drops the automatic part first when a combined write is capped', async () => {
  await ensureDefaultEvent(prisma);
  const wallet = await createWalletSpend(prisma);
  const donor = await walletDonor(1000);
  const row = await target(1000, 500);
  const result = await prisma.$transaction((tx) =>
    contributeTargetSplitTx(tx, donor.id, row.id, { donor: 700, auto: 300 }, wallet),
  );
  expect(result.cost).toBe(500);
  expect(await prisma.fundContribution.findMany({ where: { target_id: row.id } })).toMatchObject([
    { amount_cents: 500, source: 'donor' },
  ]);
  expect(await prisma.donor.findUnique({ where: { id: donor.id } })).toMatchObject({
    balance_remaining: 500,
  });
});

it('continues target-Pool money through the Default target list and leaves the rest Unused', async () => {
  await ensureDefaultEvent(prisma);
  const channel = await createTestChannel(prisma);
  channels.push(channel.id);
  const donor = await walletDonor(0);
  const donation = await prisma.donation.create({
    data: {
      donor_id: donor.id,
      external_id: crypto.randomUUID(),
      amount_cents: 1000,
      pledge_amount_cents: 1000,
      channel_id: channel.id,
      event_id: DEFAULT_EVENT_ID,
    },
  });
  donations.push(donation.id);
  const selected = await target(100, 0, channel.id);
  const listed = await target(200, 0, channel.id);
  const closest = await target(100, 0, channel.id);
  await prisma.channelDefaultTarget.create({
    data: { channel_id: channel.id, target_id: listed.id, position: 0 },
  });
  const outcome = await prisma.$transaction((tx) =>
    fulfillTargetMoneyTx(tx, {
      donorId: donor.id,
      donationId: donation.id,
      channelId: channel.id,
      asks: [ask(selected.id, 500, 0, 0)],
    }),
  );
  // $100 capped selection, $200 at the listed target, $100 at the closest target;
  // the last $100 has no eligible target and stays Unused pool money.
  expect(outcome.placedCents).toBe(400);
  expect(outcome.unplacedCents).toBe(100);
  expect(await prisma.fundTarget.findUnique({ where: { id: selected.id } })).toMatchObject({
    current_cents: 100,
    is_complete: true,
  });
  expect(await prisma.fundTarget.findUnique({ where: { id: listed.id } })).toMatchObject({
    current_cents: 200,
    is_complete: true,
  });
  expect(await prisma.fundTarget.findUnique({ where: { id: closest.id } })).toMatchObject({
    current_cents: 100,
    is_complete: true,
  });
  const rows = await prisma.fundContribution.findMany({ where: { donation_id: donation.id } });
  expect(rows).toHaveLength(3);
  const byTarget = new Map(rows.map((row) => [row.target_id, row]));
  // Only the donor's original cents keep the donor mark; the chain is auto.
  expect(byTarget.get(selected.id)).toMatchObject({ amount_cents: 100, source: 'donor' });
  expect(byTarget.get(listed.id)).toMatchObject({ amount_cents: 200, source: 'auto' });
  expect(byTarget.get(closest.id)).toMatchObject({ amount_cents: 100, source: 'auto' });
  expect(rows.reduce((sum, row) => sum + row.amount_cents, 0)).toBe(500 - 100);
});

it('flag on: the fallback fills the closest-to-completion target, own Channel before shared', async () => {
  await ensureDefaultEvent(prisma);
  const channel = await createTestChannel(prisma);
  channels.push(channel.id);
  const donor = await walletDonor(0);
  const donation = await prisma.donation.create({
    data: {
      donor_id: donor.id,
      external_id: crypto.randomUUID(),
      amount_cents: 1000,
      pledge_amount_cents: 1000,
      channel_id: channel.id,
      event_id: DEFAULT_EVENT_ID,
    },
  });
  donations.push(donation.id);
  const ownFar = await target(1000, 100, channel.id); // remaining 900
  const sharedClose = await target(100, 50); // remaining 50, shared
  const outcome = await prisma.$transaction((tx) =>
    fulfillTargetMoneyTx(tx, {
      donorId: donor.id,
      donationId: donation.id,
      channelId: channel.id,
      asks: [],
      fallbackCents: 1000,
    }),
  );
  // Own Channel targets drain first even though the shared target is closer;
  // the shared target takes the rest and the last $50 has nowhere to go.
  expect(outcome.placements).toEqual([
    { target_id: ownFar.id, donor_cents: 0, auto_cents: 900 },
    { target_id: sharedClose.id, donor_cents: 0, auto_cents: 50 },
  ]);
  expect(outcome.unplacedCents).toBe(50);
});

it('flag off: Default target list entries still take money but the closest-to-completion step never runs', async () => {
  await ensureDefaultEvent(prisma);
  await setAutoTargetFallback(false);
  try {
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const donor = await walletDonor(0);
    const donation = await prisma.donation.create({
      data: {
        donor_id: donor.id,
        external_id: crypto.randomUUID(),
        amount_cents: 500,
        pledge_amount_cents: 500,
        channel_id: channel.id,
        event_id: DEFAULT_EVENT_ID,
      },
    });
    donations.push(donation.id);
    const selected = await target(100, 0, channel.id);
    const listed = await target(200, 0, channel.id);
    const closest = await target(100, 0, channel.id);
    await prisma.channelDefaultTarget.create({
      data: { channel_id: channel.id, target_id: listed.id, position: 0 },
    });
    const outcome = await prisma.$transaction((tx) =>
      fulfillTargetMoneyTx(tx, {
        donorId: donor.id,
        donationId: donation.id,
        channelId: channel.id,
        asks: [ask(selected.id, 500, 0, 0)],
      }),
    );
    // The capped $100 selection and the $200 listed entry still place; the
    // $200 the fallback would spread over `closest` stays Unused instead.
    expect(outcome.placedCents).toBe(300);
    expect(outcome.unplacedCents).toBe(200);
    expect(await prisma.fundTarget.findUnique({ where: { id: closest.id } })).toMatchObject({
      current_cents: 0,
      is_complete: false,
    });
    const rows = await prisma.fundContribution.findMany({ where: { donation_id: donation.id } });
    expect(rows).toHaveLength(2);
    expect(rows.some((row) => row.target_id === closest.id)).toBe(false);
  } finally {
    await setAutoTargetFallback(true);
  }
});

it('flag off: shared targets take nothing; the whole fallback remainder stays Unused', async () => {
  await ensureDefaultEvent(prisma);
  await setAutoTargetFallback(false);
  try {
    const channel = await createTestChannel(prisma);
    channels.push(channel.id);
    const donor = await walletDonor(0);
    const donation = await prisma.donation.create({
      data: {
        donor_id: donor.id,
        external_id: crypto.randomUUID(),
        amount_cents: 1000,
        pledge_amount_cents: 1000,
        channel_id: channel.id,
        event_id: DEFAULT_EVENT_ID,
      },
    });
    donations.push(donation.id);
    const shared = await target(1000, 0); // shared, closest to completion
    const outcome = await prisma.$transaction((tx) =>
      fulfillTargetMoneyTx(tx, {
        donorId: donor.id,
        donationId: donation.id,
        channelId: channel.id,
        asks: [],
        fallbackCents: 1000,
      }),
    );
    expect(outcome.placements).toEqual([]);
    expect(outcome.unplacedCents).toBe(1000);
    expect(await prisma.fundContribution.findMany({ where: { donation_id: donation.id } })).toEqual(
      [],
    );
    expect(await prisma.fundTarget.findUnique({ where: { id: shared.id } })).toMatchObject({
      current_cents: 0,
    });
  } finally {
    await setAutoTargetFallback(true);
  }
});

it('opt-out (#516): fulfillment places only typed cents and stops before the Default target list', async () => {
  await ensureDefaultEvent(prisma);
  const channel = await createTestChannel(prisma);
  channels.push(channel.id);
  const donor = await walletDonor(0);
  const donation = await prisma.donation.create({
    data: {
      donor_id: donor.id,
      external_id: crypto.randomUUID(),
      amount_cents: 1000,
      pledge_amount_cents: 1000,
      channel_id: channel.id,
      event_id: DEFAULT_EVENT_ID,
    },
  });
  donations.push(donation.id);
  const selected = await target(100, 0, channel.id); // takes only $1 of the $5 ask
  const second = await target(1000, 0, channel.id);
  const listed = await target(200, 0, channel.id);
  await prisma.channelDefaultTarget.create({
    data: { channel_id: channel.id, target_id: listed.id, position: 0 },
  });
  const outcome = await prisma.$transaction((tx) =>
    fulfillTargetMoneyTx(tx, {
      donorId: donor.id,
      donationId: donation.id,
      channelId: channel.id,
      asks: [ask(selected.id, 500, 0, 0), ask(second.id, 500, 0, 1)],
      // The caller passes 0 with the opt-out; a stray fallback is ignored too.
      fallbackCents: 1000,
      auto_opt_out: true,
    }),
  );
  // Only the typed cents land: the capped excess does not continue to the
  // donor\u2019s other pick, and the Default target list takes nothing.
  expect(outcome.placements).toEqual([
    { target_id: selected.id, donor_cents: 100, auto_cents: 0 },
    { target_id: second.id, donor_cents: 500, auto_cents: 0 },
  ]);
  expect(outcome.placedCents).toBe(600);
  expect(outcome.unplacedCents).toBe(400);
  expect(await prisma.fundTarget.findUnique({ where: { id: listed.id } })).toMatchObject({
    current_cents: 0,
    is_complete: false,
  });
  const rows = await prisma.fundContribution.findMany({ where: { donation_id: donation.id } });
  expect(rows).toMatchObject([
    { target_id: selected.id, amount_cents: 100, source: 'donor' },
    { target_id: second.id, amount_cents: 500, source: 'donor' },
  ]);
});
