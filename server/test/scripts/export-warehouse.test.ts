import { afterAll, afterEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type Stripe from 'stripe';
import prisma from '../../lib/prisma.js';
import { collectParcels, csvCell, writeCsv } from '../../scripts/export-warehouse.js';

const suffix = randomUUID();
const donor = await prisma.donor.create({ data: { email: `warehouse-${suffix}@example.com` } });
const event = await prisma.event.create({
  data: { name: `Warehouse ${suffix}`, slug: `warehouse-${suffix}` },
});
const reward = await prisma.reward.create({
  data: { title: 'Race Tee', cost_cents: 2500, type: 'PHYSICAL', event_id: event.id },
});

afterEach(async () => {
  await prisma.auctionWin.deleteMany({ where: { donor_id: donor.id } });
  await prisma.auction.deleteMany({ where: { event_id: event.id } });
  await prisma.paymentRefund.deleteMany({ where: { donation: { donor_id: donor.id } } });
  await prisma.rewardClaim.deleteMany({ where: { donor_id: donor.id } });
  await prisma.donation.deleteMany({ where: { donor_id: donor.id } });
});
afterAll(async () => {
  await prisma.reward.delete({ where: { id: reward.id } });
  await prisma.event.delete({ where: { id: event.id } });
  await prisma.donor.delete({ where: { id: donor.id } });
});

type Session = {
  id: string;
  metadata?: Record<string, string>;
  goods?: number;
  refunded?: boolean;
  /** Everything Stripe sent back so far, whoever asked for it. */
  refundedCents?: number;
};

/** The two Stripe lists the export reads. */
function stripeWith(...sessions: Session[]): Stripe {
  async function* list() {
    for (const { id, metadata = {}, refunded = false, refundedCents = 0 } of sessions)
      yield {
        id,
        created: 1_796_083_200,
        payment_status: 'paid',
        metadata,
        payment_intent: {
          metadata: {},
          latest_charge: { refunded, amount_refunded: refundedCents },
          shipping: { name: 'Åsa', address: { line1: 'Storgatan 1', postal_code: '01234' } },
        },
      };
  }
  async function* listLineItems(id: string) {
    const quantity = sessions.find((session) => session.id === id)?.goods ?? 0;
    if (quantity)
      yield {
        description: 'Race Tee',
        quantity,
        price: { product: { name: 'Race Tee', metadata: { reward_id: reward.id } } },
      };
    yield { description: 'Donation', quantity: 1, price: { product: { metadata: {} } } };
  }
  return { checkout: { sessions: { list, listLineItems } } } as unknown as Stripe;
}

const collect = (...sessions: Session[]) =>
  collectParcels(stripeWith(...sessions), prisma, { from: 0, to: 1 });

async function donation(id: string, status: string, claims: string[]) {
  return prisma.donation.create({
    data: {
      external_id: id,
      donor_id: donor.id,
      amount_cents: 2500,
      status,
      reward_claims: {
        create: claims.map((claim) => ({
          reward_id: reward.id,
          donor_id: donor.id,
          amount_cents: 2500,
          status: claim,
        })),
      },
    },
    include: { reward_claims: true },
  });
}

it('packs only the units still waiting to be fulfilled', async () => {
  const id = `cs_live_${randomUUID()}`;
  const row = await donation(id, 'COMPLETED', ['PENDING', 'FULFILLED', 'REVERSED', 'CANCELLING']);
  const { rows, held } = await collect({ id, goods: 4 });
  expect(held).toEqual([]);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toContain('1× Race Tee');
  expect(rows[0]).toContain(row.id);
  expect(rows[0]!.at(-1)).toBe('');
});

it.each([
  ['a refunded reward', 'COMPLETED', ['REVERSED'], false],
  ['goods that sold out and became Wallet credit', 'COMPLETED', [], false],
  ['a refunded donation', 'REFUNDED', ['PENDING'], false],
  ['a payment refunded in the Stripe Dashboard', 'COMPLETED', ['PENDING'], true],
])('holds back %s', async (_name, status, claims, refunded) => {
  const id = `cs_held_${randomUUID()}`;
  await donation(id, status, claims);
  const { rows, held } = await collect({ id, goods: 1, refunded });
  expect(rows).toEqual([]);
  expect(held.map((row) => row.sessionId)).toEqual([id]);
});

it('does not list a parcel again once its claims are marked fulfilled', async () => {
  const id = `cs_packed_${randomUUID()}`;
  await donation(id, 'COMPLETED', ['FULFILLED', 'FULFILLED']);
  expect(await collect({ id, goods: 2 })).toEqual({
    rows: [],
    held: [{ sessionId: id, reason: 'already marked fulfilled' }],
    nothingToShip: 0,
  });
});

it.each([
  ['a partial refund made in Stripe', 500, null, /partly refunded in stripe/i],
  ['a partial refund the app made', 3000, 'SUCCEEDED', /^$/],
  ['an app refund still on its way', 3000, 'REQUESTED', /^$/],
  ['a Stripe refund on top of the one the app made', 3500, 'SUCCEEDED', /partly refunded/i],
  ['a Stripe refund after the app one failed', 500, 'FAILED', /partly refunded/i],
])('keeps the row and checks it for %s', async (_name, refundedCents, status, check) => {
  const id = `cs_part_${randomUUID()}`;
  const row = await donation(id, 'COMPLETED', ['PENDING', 'REVERSED']);
  if (status)
    await prisma.paymentRefund.create({
      data: {
        donation_id: row.id,
        claim_id: row.reward_claims.find((claim) => claim.status === 'REVERSED')!.id,
        item_cents: 2500,
        shipping_cents: 500,
        status,
        created_by: 'admin',
      },
    });
  const { rows } = await collect({ id, goods: 2, refundedCents });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toContain('1× Race Tee');
  expect(rows[0]!.at(-1)).toMatch(check);
});

it('flags a paid session the app does not know, and counts one without goods apart', async () => {
  const { rows, held, nothingToShip } = await collect(
    { id: `cs_unknown_${suffix}`, goods: 1 },
    { id: `cs_digital_${suffix}` },
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]!.at(-1)).toMatch(/not recorded/i);
  expect(held).toEqual([]);
  expect(nothingToShip).toBe(1);
});

it('packs a won physical auction by its title, never a digital one', async () => {
  const win = async (type: string) => {
    const id = `cs_auction_${randomUUID()}`;
    const auction = await prisma.auction.create({
      data: {
        title: `${type} prize`,
        type,
        starting_price_cents: 100,
        min_increment_cents: 100,
        ends_at: new Date(),
        event_id: event.id,
        win: {
          create: {
            donor_id: donor.id,
            winning_bid_cents: 100,
            checkout_session_id: id,
            status: 'FULFILLED',
          },
        },
      },
    });
    return { id, metadata: { auction_id: auction.id } };
  };
  const { rows, nothingToShip } = await collect(await win('PHYSICAL'), await win('DIGITAL'));
  expect(rows).toHaveLength(1);
  expect(rows[0]).toContain('1× PHYSICAL prize');
  expect(nothingToShip).toBe(1);
});

it.each([
  ['=HYPERLINK("x")', `"'=HYPERLINK(""x"")"`],
  ['+46 70', "'+46 70"],
  ['-1', "'-1"],
  ['@SUM(A1)', "'@SUM(A1)"],
  ['\t=1', "'\t=1"],
  ['Storgatan 1', 'Storgatan 1'],
])('keeps %j as text', (value, cell) => {
  expect(csvCell(value)).toBe(cell);
});

it('writes UTF-8 with a byte order mark, readable by the owner only', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'warehouse-'));
  try {
    const out = path.join(dir, 'out.csv');
    await writeFile(out, 'older, longer content '.repeat(50), { mode: 0o644 });
    await writeCsv(out, [['Åsa']]);
    expect((await stat(out)).mode & 0o777).toBe(0o600);
    const text = await readFile(out, 'utf8');
    expect(text.startsWith('\uFEFFcheckout_created_at,')).toBe(true);
    expect(text.endsWith('check\r\nÅsa\r\n')).toBe(true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
