import crypto from 'node:crypto';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import prisma from '../../lib/prisma.js';
import { register } from '../../lib/metrics.js';
import {
  refreshBusinessMetrics,
  stopMetricsRefresh,
  startMetricsRefresh,
} from '../../services/metrics.js';
import { fulfillTargetMoneyTx } from '../../services/targetAllocation.js';

const donors: string[] = [],
  events: string[] = [],
  destinations: string[] = [];
const value = async (name: string, labels: Record<string, string> = {}) => {
  const metrics = await register.getMetricsAsJSON();
  return metrics
    .find((m) => m.name === name)
    ?.values.find((v) => Object.entries(labels).every(([k, val]) => v.labels[k] === val))?.value;
};
async function fixture({ cash }: Readonly<{ cash: number }>) {
  const donor = await prisma.donor.create({
    data: { email: `${crypto.randomUUID()}@example.com` },
  });
  donors.push(donor.id);
  const event = await prisma.event.create({ data: { name: 'Metrics', slug: crypto.randomUUID() } });
  events.push(event.id);
  const channel = await prisma.channel.create({
    data: {
      name: `Metrics channel ${crypto.randomUUID()}`,
      slug: crypto.randomUUID(),
      event_id: event.id,
    },
  });
  const donation = await prisma.donation.create({
    data: {
      donor_id: donor.id,
      event_id: event.id,
      channel_id: channel.id,
      amount_cents: cash,
      external_id: crypto.randomUUID(),
    },
  });
  return { donor, event, channel, donation };
}
const AUTO_TARGET_FALLBACK = 'auto-target-fallback';
async function setAutoTargetFallback(enabled: boolean) {
  await prisma.featureFlag.upsert({
    where: { name: AUTO_TARGET_FALLBACK },
    update: { is_enabled: enabled },
    create: { name: AUTO_TARGET_FALLBACK, is_enabled: enabled },
  });
}
beforeEach(() => {
  register.resetMetrics();
  stopMetricsRefresh();
});
afterEach(async () => {
  stopMetricsRefresh();
  vi.restoreAllMocks();
  await setAutoTargetFallback(true);
  await prisma.balanceAdjustment.deleteMany({ where: { donor_id: { in: donors } } });
  await prisma.fundContribution.deleteMany({ where: { donor_id: { in: donors } } });
  await prisma.donation.deleteMany({ where: { donor_id: { in: donors } } });
  await prisma.donor.deleteMany({ where: { id: { in: donors } } });
  await prisma.channelDefaultTarget.deleteMany({
    where: { channel: { event_id: { in: events } } },
  });
  await prisma.fundTarget.deleteMany({ where: { event_id: { in: events } } });
  await prisma.channel.deleteMany({ where: { event_id: { in: events } } });
  await prisma.event.deleteMany({ where: { id: { in: events } } });
  await prisma.webhookDestination.deleteMany({ where: { id: { in: destinations } } });
  donors.length = events.length = destinations.length = 0;
});
afterAll(() => prisma.$disconnect());

describe('refreshBusinessMetrics', () => {
  it('populates DB gauges, retaining distinct unlabelled totals and slug breakdowns', async () => {
    // Other suites can retain donor accounts in the per-run database.
    await refreshBusinessMetrics();
    const donorsBefore = (await value('dono_donors_total'))!;
    const f = await fixture({ cash: 12345 });
    await prisma.donation.create({
      data: {
        donor_id: f.donor.id,
        amount_cents: 300,
        status: 'REFUNDED',
        external_id: crypto.randomUUID(),
      },
    });
    await prisma.donation.create({
      data: {
        donor_id: f.donor.id,
        amount_cents: 900,
        status: 'CHARGEBACK',
        external_id: crypto.randomUUID(),
      },
    });
    await refreshBusinessMetrics();
    expect(await value('dono_donors_total')).toBe(donorsBefore + 1);
    expect(await value('dono_donated_cents_total')).toBe(12645);
    expect(await value('dono_donations_total')).toBe(3);
    expect(await value('dono_donations_unassigned')).toBe(2);
    expect(
      await value('dono_donated_cents_by_channel', {
        event: f.event.slug,
        channel: f.channel.slug,
      }),
    ).toBe(12345);
    expect(await value('dono_donated_cents_by_channel', { event: '', channel: '' })).toBe(300);
    expect(await value('dono_donations_by_channel', { event: '', channel: '' })).toBe(2);
    for (const name of ['dono_donated_cents_total', 'dono_donations_total']) {
      const gauge = (await register.getMetricsAsJSON()).find((m) => m.name === name);
      expect(gauge?.values).toHaveLength(1);
      expect(gauge?.values[0]?.labels).toEqual({});
    }
  });

  it('drops stale money and Pool series when routing changes between refreshes', async () => {
    const f = await fixture({ cash: 12345 });
    await prisma.donation.update({
      where: { id: f.donation.id },
      data: { pledge_amount_cents: 12345 },
    });
    await refreshBusinessMetrics();
    expect(
      await value('dono_pool_unused_cents_by_channel', {
        channel: f.channel.slug,
        category: 'poll',
      }),
    ).toBe(12345);
    await prisma.donation.update({
      where: { id: f.donation.id },
      data: { channel_id: null, event_id: null },
    });
    await refreshBusinessMetrics();
    for (const name of [
      'dono_donated_cents_by_channel',
      'dono_donations_by_channel',
      'dono_pool_unused_cents_by_channel',
      'dono_pool_credit_cents_by_channel',
    ])
      expect(await value(name, { channel: f.channel.slug })).toBeUndefined();
    expect(await value('dono_donated_cents_by_channel', { event: '', channel: '' })).toBe(12345);
  });

  it('counts the auto-target-fallback remainder as target Unused pool cents instead of placing it', async () => {
    const setup = async (f: Awaited<ReturnType<typeof fixture>>) => {
      await prisma.donation.update({
        where: { id: f.donation.id },
        data: { pledge_amount_cents: 1000 },
      });
      const listed = await prisma.fundTarget.create({
        data: {
          event_id: f.event.id,
          channel_id: f.channel.id,
          title: 'Listed',
          target_cents: 200,
        },
      });
      await prisma.fundTarget.create({
        data: {
          event_id: f.event.id,
          channel_id: f.channel.id,
          title: 'Closest',
          target_cents: 1000,
        },
      });
      await prisma.channelDefaultTarget.create({
        data: { channel_id: f.channel.id, target_id: listed.id, position: 0 },
      });
    };
    const off = await fixture({ cash: 1000 });
    const on = await fixture({ cash: 1000 });
    await setup(off);
    await setup(on);
    const fulfill = (f: typeof off) =>
      prisma.$transaction((tx) =>
        fulfillTargetMoneyTx(tx, {
          donorId: f.donor.id,
          donationId: f.donation.id,
          channelId: f.channel.id,
          asks: [],
          fallbackCents: 1000,
        }),
      );
    const outcomeOff = await (async () => {
      await setAutoTargetFallback(false);
      try {
        return await fulfill(off);
      } finally {
        await setAutoTargetFallback(true);
      }
    })();
    const outcomeOn = await fulfill(on);
    // Both runs spend the listed entry's $200; only the flag-on run lets the
    // fallback place the other $800, so only the flag-off run leaves it Unused.
    expect(outcomeOff.unplacedCents).toBe(800);
    expect(outcomeOn.unplacedCents).toBe(0);
    await refreshBusinessMetrics();
    expect(
      await value('dono_pool_unused_cents_by_channel', {
        channel: off.channel.slug,
        category: 'target',
      }),
    ).toBe(800);
    expect(
      await value('dono_pool_unused_cents_by_channel', {
        channel: on.channel.slug,
        category: 'target',
      }),
    ).toBe(0);
  });

  it('a scrape serves the cached value until refresh, without a database transaction', async () => {
    const f = await fixture({ cash: 12345 });
    await refreshBusinessMetrics();
    await prisma.donation.update({ where: { id: f.donation.id }, data: { amount_cents: 1 } });
    const transaction = vi.spyOn(prisma, '$transaction');
    expect(await register.metrics()).toContain('dono_donated_cents_total 12345');
    expect(transaction).not.toHaveBeenCalled();
    await refreshBusinessMetrics();
    expect(await value('dono_donated_cents_total')).toBe(1);
  });

  it('keeps the previous snapshot and success time, increments the error counter and does not throw on DB failure', async () => {
    await fixture({ cash: 12345 });
    await refreshBusinessMetrics();
    const timestamp = await value('dono_metrics_last_refresh_timestamp_seconds');
    vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(new Error('db down'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(refreshBusinessMetrics()).resolves.toBeUndefined();
    expect(await value('dono_metrics_refresh_errors_total')).toBe(1);
    expect(await value('dono_donated_cents_total')).toBe(12345);
    expect(await value('dono_metrics_last_refresh_timestamp_seconds')).toBe(timestamp);
    expect(log).toHaveBeenCalled();
  });

  it('publishes legacy and new Wallet adjustment types, resetting absent types to zero', async () => {
    const f = await fixture({ cash: 12345 });
    for (const type of ['REFUND', 'WALLET_REFUND', 'FAILED_PAYMENT_REFUND'])
      await prisma.balanceAdjustment.create({
        data: {
          donor_id: f.donor.id,
          type,
          amount_cents: 100,
          balance_after_cents: 100,
          created_by: 'staff',
        },
      });
    await refreshBusinessMetrics();
    for (const type of ['REFUND', 'WALLET_REFUND', 'FAILED_PAYMENT_REFUND'])
      expect(await value('dono_balance_adjustments_total', { type })).toBe(1);
    await prisma.balanceAdjustment.deleteMany({ where: { donor_id: f.donor.id } });
    await refreshBusinessMetrics();
    expect(await value('dono_balance_adjustments_total', { type: 'FAILED_PAYMENT_REFUND' })).toBe(
      0,
    );
  });

  it('sets per-destination webhook queue gauges and clears deleted destination series', async () => {
    const d1 = await prisma.webhookDestination.create({
      data: { url: 'https://example.com', secret: 's', is_active: true },
    });
    const d2 = await prisma.webhookDestination.create({
      data: {
        url: '',
        secret: 's',
        destination_type: 'RABBITMQ',
        payload_format: 'TILTIFY',
        is_active: false,
      },
    });
    destinations.push(d1.id, d2.id);
    const now = Date.now(),
      successAt = new Date('2026-01-01T00:00:00Z');
    for (const [seq, status] of ['PENDING', 'PENDING', 'PENDING', 'FAILED', 'SUCCESS'].entries())
      await prisma.webhookDelivery.create({
        data: {
          destination_id: d1.id,
          seq,
          message_type: 'donation.created',
          payload: '{}',
          status,
          created_at: new Date(now - 120000),
          updated_at: successAt,
        },
      });
    await refreshBusinessMetrics();
    const labels = { destination_id: d1.id, payload_format: 'NATIVE' };
    expect(await value('dono_webhook_queue_depth', labels)).toBe(3);
    expect(
      await value('dono_webhook_queue_oldest_pending_age_seconds', labels),
    ).toBeGreaterThanOrEqual(120);
    expect(await value('dono_webhook_queue_oldest_pending_age_seconds', labels)).toBeLessThan(125);
    expect(await value('dono_webhook_queue_failed', labels)).toBe(1);
    expect(await value('dono_webhook_destination_last_success_timestamp_seconds', labels)).toBe(
      successAt.getTime() / 1000,
    );
    expect(await value('dono_webhook_destination_active', labels)).toBe(1);
    for (const name of [
      'dono_webhook_queue_depth',
      'dono_webhook_queue_oldest_pending_age_seconds',
      'dono_webhook_queue_failed',
      'dono_webhook_destination_last_success_timestamp_seconds',
      'dono_webhook_destination_active',
    ]) {
      expect(await value(name, { destination_id: d2.id })).toBe(0);
      expect(await value(name, { destination_id: d2.id, payload_format: 'TILTIFY' })).toBe(0);
      expect(
        await value(name, { destination_id: d2.id, payload_format: 'NATIVE' }),
      ).toBeUndefined();
    }
    await prisma.webhookDestination.delete({ where: { id: d2.id } });
    await refreshBusinessMetrics();
    expect(await value('dono_webhook_queue_depth', { destination_id: d2.id })).toBeUndefined();
  });
});

describe('startMetricsRefresh / stopMetricsRefresh', () => {
  it('starts and stops the background loop idempotently', async () => {
    const interval = vi.spyOn(globalThis, 'setInterval');
    const clear = vi.spyOn(globalThis, 'clearInterval');
    const transaction = vi.spyOn(prisma, '$transaction');
    startMetricsRefresh(100000);
    startMetricsRefresh(100000);
    stopMetricsRefresh();
    stopMetricsRefresh();
    expect(interval).toHaveBeenCalledTimes(1);
    expect(clear).toHaveBeenCalledTimes(1);
    // Drain the immediate asynchronous refresh before disconnecting the test DB.
    await Promise.all(transaction.mock.results.map((r) => r.value));
    await new Promise((resolve) => setImmediate(resolve));
  });
});
