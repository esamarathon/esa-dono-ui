import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// Keep the real outbox; replace only the delivery adapter so no network calls run.
vi.mock('../../services/webhooks/dispatcher.js', () => ({ wakeDispatcher: vi.fn() }));
import crypto from 'crypto';
import prisma from '../../lib/prisma.js';
import { previewSpendReversalTx, reverseSpendTx } from '../../services/spendReversal.js';
import { withWebhooks } from '../../services/webhooks/outbox.js';
import { DEFAULT_EVENT_ID, ensureDefaultEvent } from '../helpers/fixtures.js';

beforeAll(async () => {
  await ensureDefaultEvent(prisma);
});

const donorIds: string[] = [];
const rewardIds: string[] = [];
const pollIds: string[] = [];
const targetIds: string[] = [];

afterEach(async () => {
  await prisma.paymentRefund.deleteMany({ where: { donation: { donor_id: { in: donorIds } } } });
  await prisma.poolCredit.deleteMany({ where: { donation: { donor_id: { in: donorIds } } } });
  await prisma.rewardClaim.deleteMany({ where: { donor_id: { in: donorIds } } });
  await prisma.pollVote.deleteMany({ where: { donor_id: { in: donorIds } } });
  await prisma.fundContribution.deleteMany({ where: { donor_id: { in: donorIds } } });
  await prisma.pollOption.deleteMany({ where: { poll_id: { in: pollIds } } });
  await prisma.poll.deleteMany({ where: { id: { in: pollIds } } });
  await prisma.fundTarget.deleteMany({ where: { id: { in: targetIds } } });
  await prisma.balanceAdjustment.updateMany({
    where: { donor_id: { in: donorIds } },
    data: { donation_id: null },
  });
  await prisma.donation.deleteMany({ where: { donor_id: { in: donorIds } } });
  await prisma.balanceAdjustment.deleteMany({ where: { donor_id: { in: donorIds } } });
  await prisma.donor.deleteMany({ where: { id: { in: donorIds } } });
  await prisma.reward.deleteMany({ where: { id: { in: rewardIds } } });
  for (const ids of [donorIds, rewardIds, pollIds, targetIds]) ids.length = 0;
});
afterAll(() => prisma.$disconnect());

async function fixture() {
  const owner = await prisma.donor.create({
    data: { email: `plan-${crypto.randomUUID()}@example.com`, balance_remaining: 100 },
  });
  donorIds.push(owner.id);
  const donation = await prisma.donation.create({
    data: { donor_id: owner.id, external_id: crypto.randomUUID(), amount_cents: 1000 },
  });
  const poll = await prisma.poll.create({
    data: {
      event_id: DEFAULT_EVENT_ID,
      title: 'Plan',
      total_votes_cents: 400,
      options: { create: { label: 'A', votes_cents: 400 } },
    },
    include: { options: true },
  });
  pollIds.push(poll.id);
  const vote = await prisma.pollVote.create({
    data: {
      donor_id: owner.id,
      donation_id: donation.id,
      poll_id: poll.id,
      poll_option_id: poll.options[0]!.id,
      amount_cents: 400,
    },
  });
  const target = await prisma.fundTarget.create({
    data: { event_id: DEFAULT_EVENT_ID, title: 'Plan', target_cents: 1000, current_cents: 300 },
  });
  targetIds.push(target.id);
  const contribution = await prisma.fundContribution.create({
    data: { target_id: target.id, donor_id: owner.id, donation_id: donation.id, amount_cents: 300 },
  });
  const reward = await prisma.reward.create({
    data: { event_id: DEFAULT_EVENT_ID, title: 'Plan', type: 'DIGITAL', cost_cents: 500 },
  });
  rewardIds.push(reward.id);
  const claim = (data: { status?: string; donation_id?: string | null } = {}) =>
    prisma.rewardClaim.create({
      data: { donor_id: owner.id, reward_id: reward.id, amount_cents: 500, ...data },
    });
  return { owner, donation, vote, contribution, claim };
}

type Outcome = { ok: true } | { ok: false; status: number; message: string };
const settle = (run: () => Promise<unknown>): Promise<Outcome> =>
  run().then(
    () => ({ ok: true }) as const,
    (e: { status: number; message: string }) => ({
      ok: false as const,
      status: e.status,
      message: e.message,
    }),
  );

/** Runs preview then reverse against the same DB state and returns both outcomes. */
async function both(donorId: string, kind: string, id: string) {
  const preview = await settle(() =>
    prisma.$transaction((tx) => previewSpendReversalTx(tx, donorId, kind, id)),
  );
  const reverse = await settle(() =>
    withWebhooks((tx, _emit, publisher) =>
      reverseSpendTx(tx, donorId, kind, id, 'admin', publisher),
    ),
  );
  return { preview, reverse };
}

describe('spend reversal plan: preview and reverse agree per guard case', () => {
  const refuse = (status: number, message: string) => ({ ok: false, status, message });

  it('reversible vote, contribution and pending claim: both succeed', async () => {
    const f = await fixture();
    const claim = await f.claim({ donation_id: f.donation.id });
    for (const [kind, id] of [
      ['vote', f.vote.id],
      ['contribution', f.contribution.id],
      ['claim', claim.id],
    ] as const)
      expect(await both(f.owner.id, kind, id)).toEqual({
        preview: { ok: true },
        reverse: { ok: true },
      });
  });

  it.each([
    ['vote', 'Vote already reversed'],
    ['contribution', 'Contribution already reversed'],
  ] as const)('already reversed %s: 409 on both', async (kind, message) => {
    const f = await fixture();
    const id = kind === 'vote' ? f.vote.id : f.contribution.id;
    await withWebhooks((tx, _emit, publisher) =>
      reverseSpendTx(tx, f.owner.id, kind, id, 'admin', publisher),
    );
    const { preview, reverse } = await both(f.owner.id, kind, id);
    expect(preview).toEqual(refuse(409, message));
    expect(reverse).toEqual(preview);
  });

  it.each([
    ['reversed_at set', { status: 'REVERSED' }, 409, 'Claim already reversed'],
    ['CANCELLING', { status: 'CANCELLING' }, 409, 'Claim has a Payment refund in progress'],
    [
      'FULFILLED',
      { status: 'FULFILLED' },
      409,
      'Only pending claims can be reversed; mark fulfilled claims pending first',
    ],
    [
      'unknown status',
      { status: 'SHIPPED' },
      409,
      'Only pending claims can be reversed; mark fulfilled claims pending first',
    ],
  ] as const)('claim %s: same refusal on both', async (_name, data, status, message) => {
    const f = await fixture();
    const claim = await f.claim({ donation_id: f.donation.id, ...data });
    if (data.status === 'REVERSED')
      await prisma.rewardClaim.update({
        where: { id: claim.id },
        data: { reversed_at: new Date() },
      });
    const { preview, reverse } = await both(f.owner.id, 'claim', claim.id);
    expect(preview).toEqual(refuse(status, message));
    expect(reverse).toEqual(preview);
  });

  it('charged-back funding donation: same 409 on both for every kind', async () => {
    const f = await fixture();
    const claim = await f.claim({ donation_id: f.donation.id });
    await prisma.donation.update({ where: { id: f.donation.id }, data: { status: 'CHARGEBACK' } });
    for (const [kind, id] of [
      ['vote', f.vote.id],
      ['contribution', f.contribution.id],
      ['claim', claim.id],
    ] as const) {
      const { preview, reverse } = await both(f.owner.id, kind, id);
      expect(preview).toEqual(refuse(409, 'Cannot reverse spending from a charged-back donation'));
      expect(reverse).toEqual(preview);
    }
  });

  it('requested Payment refund on the funding donation: same 409 on both', async () => {
    const f = await fixture();
    const claim = await f.claim({ donation_id: f.donation.id });
    await prisma.paymentRefund.create({
      data: {
        donation_id: f.donation.id,
        claim_id: claim.id,
        item_cents: 500,
        status: 'REQUESTED',
        created_by: 'admin',
      },
    });
    for (const [kind, id] of [
      ['vote', f.vote.id],
      ['contribution', f.contribution.id],
    ] as const) {
      const { preview, reverse } = await both(f.owner.id, kind, id);
      expect(preview).toEqual(refuse(409, 'A Payment refund is requested for this donation'));
      expect(reverse).toEqual(preview);
    }
  });

  it('wrong donor, missing row, missing donor, invalid type: same refusal on both', async () => {
    const f = await fixture();
    const other = await prisma.donor.create({
      data: { email: `plan-${crypto.randomUUID()}@example.com` },
    });
    donorIds.push(other.id);
    const missing = crypto.randomUUID();
    const cases = [
      [other.id, 'vote', f.vote.id, refuse(404, 'Vote not found')],
      [f.owner.id, 'claim', missing, refuse(404, 'Claim not found')],
      [f.owner.id, 'contribution', missing, refuse(404, 'Contribution not found')],
      [missing, 'vote', f.vote.id, refuse(404, 'Donor not found')],
      [
        f.owner.id,
        'bogus',
        f.vote.id,
        refuse(400, 'Invalid spend_type. Must be claim, vote, or contribution'),
      ],
    ] as const;
    for (const [donorId, kind, id, expected] of cases) {
      const { preview, reverse } = await both(donorId, kind, id);
      expect(preview).toEqual(expected);
      expect(reverse).toEqual(expected);
    }
  });
});
