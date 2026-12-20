import { afterAll, expect, it, vi } from 'vitest';
import express from 'express';
import prisma from '../../lib/prisma.js';
import adminRouter from '../../routes/admin.js';
import donorRouter from '../../routes/donor.js';
import pledgeRouter from '../../routes/pledge.js';
import { Executor } from '../../scripts/simulator/executor.js';
import type { Catalog } from '../../scripts/simulator/types.js';
import rewardsRouter from '../../routes/rewards.js';
import { createTestChannel, DEFAULT_EVENT_ID } from '../helpers/fixtures.js';
import crypto from 'crypto';

vi.mock('../../services/email.js', () => ({ sendMagicLink: vi.fn().mockResolvedValue(undefined) }));
afterAll(() => prisma.$disconnect());

it('pays a pledge that needs new money through the real admin intake', async () => {
  const channel = await createTestChannel(prisma);
  const target = await prisma.fundTarget.create({
    data: {
      event_id: DEFAULT_EVENT_ID,
      channel_id: channel.id,
      title: 'Simulator target',
      target_cents: 100000,
    },
  });
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRouter);
  app.use('/api/donor', donorRouter);
  app.use('/api/pledge', pledgeRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture address');
  const catalog: Catalog = {
    channels: ['c'],
    rewards: [],
    pledgeableRewards: [],
    rewardCostCents: {},
    rewardType: {},
    rewardCustomLabel: {},
    rewardVariants: {},
    polls: [],
    targets: ['g'],
    auctions: [],
    channelOf: { g: 'c' },
    resolve: { c: channel.id, g: target.id },
  };
  const executor = new Executor({
    baseUrl: `http://127.0.0.1:${address.port}`,
    adminKey: 'test-admin-key',
    runId: `intake-${target.id}`,
    catalog,
  });
  try {
    const funded = await executor.execute({
      seq: 0,
      delayMs: 0,
      actor: { donorRef: 'd1' },
      action: 'DONATE',
      params: { amountCents: 500, channelRef: 'c' },
    });
    expect(funded.accepted).toBe(true);

    // $20 for the target against a $5 Wallet: the pledge needs $15 of new money.
    const outcome = await executor.execute({
      seq: 1,
      delayMs: 0,
      actor: { donorRef: 'd1' },
      action: 'PLEDGE_CHECKOUT',
      params: { pledgeAmountCents: 2000 },
      targetRef: { channelRef: 'c' },
      items: [{ kind: 'TARGET', targetRef: 'g', amountCents: 2000 }],
    });
    expect(outcome).toMatchObject({ accepted: true });

    const pledge = await prisma.pendingPledge.findFirstOrThrow({
      where: { channel_id: channel.id },
    });
    expect(pledge).toMatchObject({ status: 'FULFILLED', new_money_cents: 1500 });
    const paid = await prisma.donation.findUniqueOrThrow({
      where: { id: pledge.fulfilled_by_donation_id! },
    });
    expect(paid).toMatchObject({ amount_cents: 1500, channel_id: channel.id });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const donors = await prisma.donor.findMany({
      where: { email: { contains: `intake-${target.id}` } },
      select: { id: true },
    });
    const donorIds = donors.map((d) => d.id);
    await prisma.fundContribution.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.balanceAdjustment.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.pendingPledge.deleteMany({ where: { channel_id: channel.id } });
    await prisma.donation.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.donor.deleteMany({ where: { id: { in: donorIds } } });
    await prisma.fundTarget.delete({ where: { id: target.id } });
    await prisma.channel.delete({ where: { id: channel.id } });
  }
});

it('carries a picked variant through CLAIM_REWARD and PLEDGE_CHECKOUT (#67)', async () => {
  // The executor resolves the reward through the public catalog, which lists
  // only active-Event rows (#395).
  const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 8);
  const event = await prisma.event.create({
    data: { name: `Executor Intake ${suffix}`, slug: `executor-intake-${suffix}`, is_active: true },
  });
  const channel = await createTestChannel(prisma, { event_id: event.id });
  const reward = await prisma.reward.create({
    data: {
      event_id: event.id,
      title: 'Variant badge',
      type: 'DIGITAL',
      cost_cents: 500,
    },
  });
  const variant = await prisma.rewardVariant.create({
    data: { reward_id: reward.id, options: '{"finish":"Gold"}', options_key: 'finish=Gold' },
  });
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRouter);
  app.use('/api/donor', donorRouter);
  app.use('/api/pledge', pledgeRouter);
  app.use('/api/rewards', rewardsRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture address');
  const catalog: Catalog = {
    channels: ['c'],
    rewards: ['r1'],
    pledgeableRewards: ['r1'],
    rewardCostCents: { r1: 500 },
    rewardType: { r1: 'DIGITAL' },
    rewardCustomLabel: { r1: null },
    rewardVariants: { r1: ['r1v1'] },
    polls: [],
    targets: [],
    auctions: [],
    channelOf: { r1: 'c' },
    resolve: { c: channel.id, r1: reward.id, r1v1: variant.id },
  };
  const executor = new Executor({
    baseUrl: `http://127.0.0.1:${address.port}`,
    adminKey: 'test-admin-key',
    runId: `variant-${variant.id}`,
    catalog,
  });
  try {
    const funded = await executor.execute({
      seq: 0,
      delayMs: 0,
      actor: { donorRef: 'd1' },
      action: 'DONATE',
      params: { amountCents: 1000, channelRef: 'c' },
    });
    expect(funded.accepted).toBe(true);

    // A direct claim names its variant; the claim row records it (#67).
    const claimed = await executor.execute({
      seq: 1,
      delayMs: 0,
      actor: { donorRef: 'd1' },
      action: 'CLAIM_REWARD',
      params: { quantity: 1 },
      targetRef: { rewardRef: 'r1', variantRef: 'r1v1', channelRef: 'c' },
    });
    expect(claimed).toMatchObject({ accepted: true });
    const direct = await prisma.rewardClaim.findFirstOrThrow({ where: { reward_id: reward.id } });
    expect(direct.variant_id).toBe(variant.id);

    // A pledge line carries the same variant into its staged item (#67).
    const pledged = await executor.execute({
      seq: 2,
      delayMs: 0,
      actor: { donorRef: 'd1' },
      action: 'PLEDGE_CHECKOUT',
      params: { pledgeAmountCents: 1000 },
      targetRef: { channelRef: 'c' },
      items: [
        { kind: 'REWARD', rewardRef: 'r1', variantRef: 'r1v1', amountCents: 500, quantity: 2 },
      ],
    });
    expect(pledged).toMatchObject({ accepted: true });
    const item = await prisma.pledgeItem.findFirstOrThrow({
      where: { kind: 'REWARD', pledge: { channel_id: channel.id } },
    });
    expect(item.variant_id).toBe(variant.id);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const donors = await prisma.donor.findMany({
      where: { email: { contains: `variant-${variant.id}` } },
      select: { id: true },
    });
    const donorIds = donors.map((d) => d.id);
    await prisma.rewardClaim.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.balanceAdjustment.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.pendingPledge.deleteMany({ where: { channel_id: channel.id } });
    await prisma.donation.deleteMany({ where: { donor_id: { in: donorIds } } });
    await prisma.donor.deleteMany({ where: { id: { in: donorIds } } });
    await prisma.reward.delete({ where: { id: reward.id } });
    await prisma.channel.delete({ where: { id: channel.id } });
    await prisma.event.delete({ where: { id: event.id } });
  }
});
