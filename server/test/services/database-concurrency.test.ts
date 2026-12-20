import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import { claimRewardTx, contributeTargetTx } from '../../services/spend.js';
import { createWalletSpend } from '../helpers/fixtures.js';

// Separate clients matter: a process-local queue cannot protect PostgreSQL's
// connection pool or another backend's financial transaction.
const first = createDatabaseClient();
const second = createDatabaseClient();
afterAll(async () => {
  await Promise.all([first.$disconnect(), second.$disconnect()]);
});

describe('database transaction serialization', () => {
  it('allows only one of two independent clients to spend the same Wallet money', async () => {
    const event = await first.event.create({
      data: { name: 'Wallet race', slug: randomUUID(), is_active: true },
    });
    const wallet = await createWalletSpend(first, event.id);
    const donor = await first.donor.create({
      data: { email: `${randomUUID()}@example.com`, balance_remaining: 1000 },
    });
    const target = await first.fundTarget.create({
      data: { event_id: event.id, title: 'Wallet race', target_cents: 10000 },
    });
    try {
      const results = await Promise.allSettled([
        first.$transaction((tx) => contributeTargetTx(tx, donor.id, target.id, 700, wallet)),
        second.$transaction((tx) => contributeTargetTx(tx, donor.id, target.id, 700, wallet)),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.find((r) => r.status === 'rejected');
      expect(rejected?.status === 'rejected' && rejected.reason.message).toContain(
        'Insufficient balance',
      );
      expect(await first.donor.findUniqueOrThrow({ where: { id: donor.id } })).toMatchObject({
        balance_remaining: 300,
      });
      expect(await first.fundTarget.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({
        current_cents: 700,
      });
      expect(await first.fundContribution.count({ where: { target_id: target.id } })).toBe(1);
    } finally {
      await first.fundContribution.deleteMany({ where: { target_id: target.id } });
      await first.fundTarget.delete({ where: { id: target.id } });
      await first.donor.delete({ where: { id: donor.id } });
      await first.channel.deleteMany({ where: { event_id: event.id } });
      await first.event.delete({ where: { id: event.id } });
    }
  });

  it('does not oversell the last reward across independent clients', async () => {
    const event = await first.event.create({
      data: { name: 'Stock race', slug: randomUUID(), is_active: true },
    });
    const wallet = await createWalletSpend(first, event.id);
    const donors = await Promise.all(
      [0, 1].map(() =>
        first.donor.create({
          data: { email: `${randomUUID()}@example.com`, balance_remaining: 1000 },
        }),
      ),
    );
    const reward = await first.reward.create({
      data: {
        event_id: event.id,
        title: 'Last unit',
        type: 'DIGITAL',
        cost_cents: 500,
        quantity_total: 1,
      },
    });
    try {
      const results = await Promise.allSettled([
        first.$transaction((tx) =>
          claimRewardTx(tx, donors[0]!.id, reward.id, null, undefined, 1, wallet),
        ),
        second.$transaction((tx) =>
          claimRewardTx(tx, donors[1]!.id, reward.id, null, undefined, 1, wallet),
        ),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.find((r) => r.status === 'rejected');
      expect(rejected?.status === 'rejected' && rejected.reason.message).toContain('sold out');
      expect(await first.reward.findUniqueOrThrow({ where: { id: reward.id } })).toMatchObject({
        quantity_claimed: 1,
      });
      expect(await first.rewardClaim.count({ where: { reward_id: reward.id } })).toBe(1);
      const balances = await first.donor.findMany({
        where: { id: { in: donors.map((d) => d.id) } },
      });
      expect(balances.map((d) => d.balance_remaining).sort((a, b) => a - b)).toEqual([500, 1000]);
    } finally {
      await first.rewardClaim.deleteMany({ where: { reward_id: reward.id } });
      await first.reward.delete({ where: { id: reward.id } });
      await first.donor.deleteMany({ where: { id: { in: donors.map((d) => d.id) } } });
      await first.channel.deleteMany({ where: { event_id: event.id } });
      await first.event.delete({ where: { id: event.id } });
    }
  });

  it('never lets two clients overfill a target target', async () => {
    const event = await first.event.create({
      data: { name: 'Target cap', slug: randomUUID(), is_active: true },
    });
    const wallet = await createWalletSpend(first, event.id);
    const donors = await Promise.all(
      [0, 1].map(() =>
        first.donor.create({
          data: { email: `${randomUUID()}@example.com`, balance_remaining: 1000 },
        }),
      ),
    );
    const target = await first.fundTarget.create({
      data: { event_id: event.id, title: 'Target cap', target_cents: 1000, current_cents: 900 },
    });
    try {
      const results = await Promise.allSettled([
        first.$transaction((tx) => contributeTargetTx(tx, donors[0]!.id, target.id, 700, wallet)),
        second.$transaction((tx) => contributeTargetTx(tx, donors[1]!.id, target.id, 700, wallet)),
      ]);
      // The serialized read caps the first at the last $1.00; the second then
      // sees a complete target and places nothing.
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      expect(fulfilled).toHaveLength(1);
      expect(fulfilled[0]!.status === 'fulfilled' && fulfilled[0]!.value.cost).toBe(100);
      const rejected = results.find((r) => r.status === 'rejected');
      expect(rejected?.status === 'rejected' && rejected.reason.message).toContain(
        'Target not found, inactive, or complete',
      );
      expect(await first.fundTarget.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({
        current_cents: 1000,
      });
      expect(
        (
          await first.fundContribution.aggregate({
            where: { target_id: target.id },
            _sum: { amount_cents: true },
          })
        )._sum.amount_cents,
      ).toBe(100);
      expect(
        (await first.donor.findMany({ where: { id: { in: donors.map((d) => d.id) } } }))
          .map((d) => d.balance_remaining)
          .sort((a, b) => a - b),
      ).toEqual([900, 1000]);
    } finally {
      await first.fundContribution.deleteMany({ where: { target_id: target.id } });
      await first.fundTarget.delete({ where: { id: target.id } });
      await first.donor.deleteMany({ where: { id: { in: donors.map((d) => d.id) } } });
      await first.channel.deleteMany({ where: { event_id: event.id } });
      await first.event.delete({ where: { id: event.id } });
    }
  });

  it('rolls back array transactions and releases the transaction lock', async () => {
    const email = `${randomUUID()}@example.com`;
    await expect(
      first.$transaction([
        first.donor.create({ data: { email, balance_remaining: 1000 } }),
        first.donor.create({ data: { email, balance_remaining: 2000 } }),
      ]),
    ).rejects.toThrow();
    expect(await second.donor.count({ where: { email } })).toBe(0);
    await second.$transaction(async (tx) => {
      expect(await tx.donor.count({ where: { email } })).toBe(0);
    });
  });
});
