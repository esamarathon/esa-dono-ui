import type { Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import {
  claimRewardTx,
  contributeTargetTx,
  proposeCustomEntryTx,
  votePollTx,
  type SpendFunding,
} from '../../services/spend.js';
import {
  DEFAULT_EVENT_ID,
  createTestChannel,
  createWalletSpend,
  ensureDefaultEvent,
} from '../helpers/fixtures.js';

// The spend module owns the Wallet Channel scope (ADR-0012) and the Payment
// refund freeze (ADR-0011 §5): callers only name the funding source.
const prisma = createDatabaseClient();

beforeAll(async () => {
  await ensureDefaultEvent(prisma);
});
afterAll(async () => {
  await prisma.$disconnect();
});

async function makeDonor(balance: number) {
  return prisma.donor.create({
    data: {
      email: `funding-${Date.now()}-${Math.random()}@example.com`,
      balance_remaining: balance,
      total_donated: balance,
    },
  });
}

describe('Wallet funding scope', () => {
  async function setup() {
    const donor = await makeDonor(5000);
    const channel = await createTestChannel(prisma);
    const other = await createTestChannel(prisma);
    const reward = await prisma.reward.create({
      data: {
        event_id: DEFAULT_EVENT_ID,
        channel_id: other.id,
        title: 'Other channel',
        type: 'DIGITAL',
        cost_cents: 500,
      },
    });
    const poll = await prisma.poll.create({
      data: {
        event_id: DEFAULT_EVENT_ID,
        channel_id: other.id,
        title: 'Other channel',
        allow_custom_entries: true,
        options: { create: [{ label: 'Choice' }] },
      },
      include: { options: true },
    });
    const target = await prisma.fundTarget.create({
      data: {
        event_id: DEFAULT_EVENT_ID,
        channel_id: other.id,
        title: 'Other channel',
        target_cents: 5000,
      },
    });
    return { donor, channel, reward, poll, target };
  }

  async function cleanup(s: Awaited<ReturnType<typeof setup>>) {
    await prisma.pollVote.deleteMany({ where: { donor_id: s.donor.id } });
    await prisma.pollCustomEntry.deleteMany({ where: { donor_id: s.donor.id } });
    await prisma.rewardClaim.deleteMany({ where: { donor_id: s.donor.id } });
    await prisma.fundContribution.deleteMany({ where: { donor_id: s.donor.id } });
    await prisma.reward.delete({ where: { id: s.reward.id } });
    await prisma.poll.delete({ where: { id: s.poll.id } });
    await prisma.fundTarget.delete({ where: { id: s.target.id } });
    await prisma.donor.delete({ where: { id: s.donor.id } });
  }

  it('rejects every Wallet spend onto an incentive of another Channel, before any write', async () => {
    const s = await setup();
    const wallet: SpendFunding = { mode: 'wallet', channel_id: s.channel.id };
    const option = s.poll.options[0]!.id;
    try {
      const spends: Array<(tx: Prisma.TransactionClient) => Promise<unknown>> = [
        (tx: Prisma.TransactionClient) =>
          claimRewardTx(tx, s.donor.id, s.reward.id, null, {}, 1, wallet),
        (tx: Prisma.TransactionClient) =>
          votePollTx(tx, s.donor.id, s.poll.id, option, 100, wallet),
        (tx: Prisma.TransactionClient) =>
          proposeCustomEntryTx(tx, s.donor.id, s.poll.id, 'Idea', 100, wallet),
        (tx: Prisma.TransactionClient) =>
          contributeTargetTx(tx, s.donor.id, s.target.id, 100, wallet),
      ];
      for (const spend of spends)
        await expect(prisma.$transaction(spend)).rejects.toMatchObject({
          status: 400,
          message: expect.stringContaining('not available on this Channel'),
        });
      expect(await prisma.donor.findUnique({ where: { id: s.donor.id } })).toMatchObject({
        balance_remaining: 5000,
      });
    } finally {
      await cleanup(s);
    }
  });

  it('requires an active Channel', async () => {
    const s = await setup();
    const inactive = await createTestChannel(prisma, { is_active: false });
    try {
      for (const channel_id of [undefined, 42, 'missing', inactive.id])
        await expect(
          prisma.$transaction((tx) =>
            contributeTargetTx(tx, s.donor.id, s.target.id, 100, { mode: 'wallet', channel_id }),
          ),
        ).rejects.toMatchObject({
          status: channel_id === 'missing' || channel_id === inactive.id ? 404 : 400,
        });
    } finally {
      await cleanup(s);
    }
  });

  it('funds an incentive available on the named Channel', async () => {
    const s = await setup();
    try {
      const channelWallet = { mode: 'wallet' as const, channel_id: s.reward.channel_id };
      await prisma.$transaction(async (tx) => {
        await claimRewardTx(tx, s.donor.id, s.reward.id, null, {}, 1, channelWallet);
        await contributeTargetTx(tx, s.donor.id, s.target.id, 100, channelWallet);
      });
      expect(await prisma.donor.findUnique({ where: { id: s.donor.id } })).toMatchObject({
        balance_remaining: 5000 - 500 - 100,
      });
      // A shared incentive (no Channel) is available on any Channel of its Event.
      const shared = await prisma.fundTarget.create({
        data: { event_id: DEFAULT_EVENT_ID, title: 'Shared', target_cents: 1000 },
      });
      await prisma.$transaction((tx) =>
        contributeTargetTx(tx, s.donor.id, shared.id, 100, {
          mode: 'wallet',
          channel_id: s.channel.id,
        }),
      );
      await prisma.fundContribution.deleteMany({ where: { target_id: shared.id } });
      await prisma.fundTarget.delete({ where: { id: shared.id } });
    } finally {
      await cleanup(s);
    }
  });
});

describe('Pool funding and the Payment refund freeze', () => {
  async function setup() {
    const donor = await makeDonor(0);
    const donation = await prisma.donation.create({
      data: {
        external_id: `freeze-${Math.random()}`,
        event_id: DEFAULT_EVENT_ID,
        donor_id: donor.id,
        amount_cents: 1000,
        pledge_amount_cents: 1000,
      },
    });
    const reward = await prisma.reward.create({
      data: { event_id: DEFAULT_EVENT_ID, title: 'Physical', type: 'PHYSICAL', cost_cents: 100 },
    });
    const claim = await prisma.rewardClaim.create({
      data: { reward_id: reward.id, donor_id: donor.id, donation_id: donation.id, amount_cents: 0 },
    });
    const target = await prisma.fundTarget.create({
      data: { event_id: DEFAULT_EVENT_ID, title: 'Target', target_cents: 5000 },
    });
    const poll = await prisma.poll.create({
      data: {
        event_id: DEFAULT_EVENT_ID,
        title: 'Poll',
        allow_custom_entries: true,
        options: { create: [{ label: 'Choice' }] },
      },
      include: { options: true },
    });
    return { donor, donation, reward, claim, target, poll };
  }

  async function cleanup(s: Awaited<ReturnType<typeof setup>>) {
    await prisma.paymentRefund.deleteMany({ where: { donation_id: s.donation.id } });
    await prisma.pollVote.deleteMany({ where: { donation_id: s.donation.id } });
    await prisma.fundContribution.deleteMany({ where: { target_id: s.target.id } });
    await prisma.rewardClaim.deleteMany({ where: { donor_id: s.donor.id } });
    await prisma.donation.delete({ where: { id: s.donation.id } });
    await prisma.reward.delete({ where: { id: s.reward.id } });
    await prisma.fundTarget.delete({ where: { id: s.target.id } });
    await prisma.poll.delete({ where: { id: s.poll.id } });
    await prisma.donor.delete({ where: { id: s.donor.id } });
  }

  it('rejects a Pool spend of a donation with a REQUESTED Payment refund, and resumes once resolved', async () => {
    const s = await setup();
    const pool = { mode: 'pool' as const, donation_id: s.donation.id, source: 'donor' as const };
    const refund = await prisma.paymentRefund.create({
      data: {
        donation_id: s.donation.id,
        claim_id: s.claim.id,
        item_cents: 0,
        status: 'REQUESTED',
        created_by: 'test',
      },
    });
    try {
      await expect(
        prisma.$transaction((tx) =>
          votePollTx(tx, s.donor.id, s.poll.id, s.poll.options[0]!.id, 100, pool),
        ),
      ).rejects.toMatchObject({ status: 409, message: expect.stringContaining('Payment refund') });
      await expect(
        prisma.$transaction((tx) => contributeTargetTx(tx, s.donor.id, s.target.id, 100, pool)),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        prisma.$transaction((tx) =>
          proposeCustomEntryTx(tx, s.donor.id, s.poll.id, 'Idea', 100, pool),
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(await prisma.pollVote.count({ where: { donation_id: s.donation.id } })).toBe(0);

      await prisma.paymentRefund.update({
        where: { id: refund.id },
        data: { status: 'SUCCEEDED' },
      });
      await prisma.$transaction((tx) =>
        votePollTx(tx, s.donor.id, s.poll.id, s.poll.options[0]!.id, 100, pool),
      );
      expect(await prisma.pollVote.count({ where: { donation_id: s.donation.id } })).toBe(1);
    } finally {
      await cleanup(s);
    }
  });

  it('does not freeze Wallet spends linked to a legacy donation', async () => {
    const s = await setup();
    const wallet = await createWalletSpend(prisma);
    await prisma.donor.update({ where: { id: s.donor.id }, data: { balance_remaining: 500 } });
    try {
      await prisma.$transaction((tx) =>
        contributeTargetTx(tx, s.donor.id, s.target.id, 100, {
          mode: 'legacy_pledge',
          donation_id: s.donation.id,
        }),
      );
      await prisma.$transaction((tx) =>
        contributeTargetTx(tx, s.donor.id, s.target.id, 100, wallet),
      );
      expect(await prisma.donor.findUnique({ where: { id: s.donor.id } })).toMatchObject({
        balance_remaining: 300,
      });
    } finally {
      await cleanup(s);
    }
  });
});
