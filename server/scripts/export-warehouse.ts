/**
 * Warehouse export: one CSV row per parcel, listing the goods to pack and the
 * shipping address Stripe collected.
 *
 * Stripe knows what was paid for and where it goes; this app's database knows
 * what is still owed. A paid Checkout Session alone is not a parcel: its reward
 * may be refunded, its claim reversed, or the payment kept as Wallet credit
 * because the goods sold out. So each paid session is matched with the donation
 * (or the auction win) it settled, and only claims still waiting to be fulfilled
 * are packed. The database is read, never written.
 *
 * The zero-amount line items are the purchased goods: this app writes one per
 * physical reward row, each with `reward_id`/`variant_id` product metadata
 * (ADR-0015). They supply the labels. An auction payment has no such row; its
 * item is the auction's title.
 *
 * The address exists only on the Stripe payment; it is written to this file and
 * never stored by the application (ADR-0002). Treat the CSV as personal data:
 * keep it off the repository and delete it when the warehouse is done.
 *
 * Usage (from the repo root; DATABASE_URL is the app's own database):
 *   STRIPE_SECRET_KEY=rk_live_…  DATABASE_URL=… \
 *     npm run export:warehouse --workspace server -- \
 *     --from=2026-12-01 --to=2026-12-24 --out="$HOME/packing/warehouse.csv"
 *
 * `--from` and `--to` are inclusive dates in ISO form (UTC days). Test-mode keys
 * export test payments; the run prints which mode it used.
 */
import { open } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { PrismaClient } from '@prisma/client';
import { unitKey } from '@dono/shared';
import Stripe from 'stripe';
import prisma from '../lib/prisma.js';

const COLUMNS = [
  'checkout_created_at',
  'checkout_session_id',
  'donation_id',
  'pledge_token',
  'items',
  'ship_to_name',
  'phone',
  'address_line1',
  'address_line2',
  'city',
  'postal_code',
  'state',
  'country',
  'check',
];

/**
 * RFC 4180 quoting: quote a cell that holds a comma, quote or line break.
 * Donors type the name and address, and a spreadsheet runs a cell that starts
 * with one of `= + - @` (or a tab or CR before one) as a formula; an apostrophe
 * in front keeps it text.
 */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const raw = String(value);
  const text = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function option(name: string): string {
  const prefix = `--${name}=`;
  const value = process.argv.find((entry) => entry.startsWith(prefix))?.slice(prefix.length);
  if (!value) throw new Error(`--${name}=… is required`);
  return value;
}

function utcDay(value: string, endOfDay: boolean): number {
  const ms = Date.parse(value.endsWith('Z') ? value : `${value}T00:00:00Z`);
  if (Number.isNaN(ms)) throw new Error(`--from/--to must be ISO dates, got "${value}"`);
  return Math.floor(ms / 1000) + (endOfDay ? 86_399 : 0);
}

/** What the `check` column says: a human decides before the parcel is packed. */
const CHECK = {
  unknown: 'Not recorded in the app; do not pack yet',
  partRefund: 'Partly refunded in Stripe; ask before packing',
};

/** What one paid session means for the packer. */
type Verdict =
  | {
      kind: 'ship';
      items: string;
      donationId?: string;
      check?: string;
      /** Money the app itself sent back for this payment. */
      appRefundedCents?: number;
    }
  /** Nothing in it was ever a parcel (a digital-only pledge). */
  | { kind: 'nothing' }
  /** Goods were paid for, but must not leave the warehouse. */
  | { kind: 'held'; reason: string };

/** The purchased goods of one session: line items this app wrote with reward metadata. */
async function goodsOf(stripe: Stripe, sessionId: string) {
  const goods: Array<{ key: string; label: string; quantity: number }> = [];
  for await (const line of stripe.checkout.sessions.listLineItems(sessionId, {
    limit: 100,
    expand: ['data.price.product'],
  })) {
    const product =
      line.price && typeof line.price.product === 'object' ? line.price.product : null;
    if (!product || !('metadata' in product) || !product.metadata?.reward_id) continue;
    goods.push({
      key: unitKey(product.metadata.reward_id, product.metadata.variant_id ?? null),
      label: line.description ?? product.name ?? 'item',
      quantity: line.quantity ?? 1,
    });
  }
  return goods;
}

const itemList = (goods: Array<{ label: string; quantity: number }>) =>
  goods.map((item) => `${item.quantity}× ${item.label}`).join('; ');

async function pledgeVerdict(
  stripe: Stripe,
  db: PrismaClient,
  sessionId: string,
): Promise<Verdict> {
  const goods = await goodsOf(stripe, sessionId);
  if (goods.length === 0) return { kind: 'nothing' };
  const donation = await db.donation.findUnique({
    where: { external_id: sessionId },
    select: {
      id: true,
      status: true,
      pledge: { select: { status: true } },
      reward_claims: { select: { reward_id: true, variant_id: true, status: true } },
      payment_refunds: { select: { status: true, item_cents: true, shipping_cents: true } },
    },
  });
  // Paid, but the app has no record of it: a human decides, so it stays listed.
  if (!donation)
    return {
      kind: 'ship',
      items: itemList(goods),
      check: CHECK.unknown,
    };
  if (donation.status !== 'COMPLETED')
    return { kind: 'held', reason: `donation is ${donation.status}` };
  if (donation.pledge && donation.pledge.status !== 'FULFILLED')
    return { kind: 'held', reason: `kept as wallet credit (${donation.pledge.status})` };
  // One claim is one unit, and only PENDING is still owed: FULFILLED is packed
  // already, CANCELLING is a refund on its way, REVERSED is gone.
  const owed = new Map<string, number>();
  for (const claim of donation.reward_claims) {
    if (claim.status !== 'PENDING') continue;
    const key = unitKey(claim.reward_id, claim.variant_id);
    owed.set(key, (owed.get(key) ?? 0) + 1);
  }
  const live = goods
    .map((item) => ({ ...item, quantity: Math.min(item.quantity, owed.get(item.key) ?? 0) }))
    .filter((item) => item.quantity > 0);
  if (live.length === 0) {
    const bought = new Set(goods.map((item) => item.key));
    const fulfilled = donation.reward_claims.some(
      (claim) =>
        claim.status === 'FULFILLED' && bought.has(unitKey(claim.reward_id, claim.variant_id)),
    );
    return {
      kind: 'held',
      reason: fulfilled
        ? 'already marked fulfilled'
        : 'no live claim (refunded, reversed or sold out)',
    };
  }
  // FAILED and RESOLVED refunds never left, or came back. A REQUESTED one may
  // have reached Stripe already.
  const appRefundedCents = donation.payment_refunds
    .filter((refund) => refund.status !== 'FAILED' && refund.status !== 'RESOLVED')
    .reduce((sum, refund) => sum + refund.item_cents + refund.shipping_cents, 0);
  return { kind: 'ship', items: itemList(live), donationId: donation.id, appRefundedCents };
}

async function auctionVerdict(
  db: PrismaClient,
  auctionId: string,
  sessionId: string,
  hasAddress: boolean,
): Promise<Verdict> {
  const auction = await db.auction.findUnique({
    where: { id: auctionId },
    select: {
      title: true,
      type: true,
      win: { select: { checkout_session_id: true, status: true } },
    },
  });
  if (!auction)
    return hasAddress
      ? {
          kind: 'ship',
          items: '1× Auction prize',
          check: CHECK.unknown,
        }
      : { kind: 'nothing' };
  if (auction.type !== 'PHYSICAL') return { kind: 'nothing' };
  if (auction.win?.checkout_session_id !== sessionId || auction.win.status !== 'FULFILLED')
    return { kind: 'held', reason: 'not the winning payment of its auction' };
  return { kind: 'ship', items: `1× ${auction.title}` };
}

export async function collectParcels(
  stripe: Stripe,
  db: PrismaClient,
  range: { from: number; to: number },
) {
  const rows: string[][] = [];
  const held: Array<{ sessionId: string; reason: string }> = [];
  let nothingToShip = 0;
  for await (const session of stripe.checkout.sessions.list({
    created: { gte: range.from, lte: range.to },
    status: 'complete',
    limit: 100,
    expand: ['data.payment_intent.latest_charge'],
  })) {
    if (session.payment_status !== 'paid') continue;
    const intent =
      session.payment_intent && typeof session.payment_intent === 'object'
        ? session.payment_intent
        : null;
    const charge =
      intent?.latest_charge && typeof intent.latest_charge === 'object'
        ? intent.latest_charge
        : null;
    const shipping = intent?.shipping ?? null;
    const address = shipping?.address ?? null;
    const auctionId = session.metadata?.auction_id;
    let verdict = auctionId
      ? await auctionVerdict(db, auctionId, session.id, !!address)
      : await pledgeVerdict(stripe, db, session.id);
    // A refund made in the Stripe Dashboard never reaches the claim. A partial one
    // does not say what it was for, so a human decides.
    if (verdict.kind === 'ship' && charge?.refunded)
      verdict = { kind: 'held', reason: 'fully refunded in Stripe' };
    else if (
      verdict.kind === 'ship' &&
      !verdict.check &&
      (charge?.amount_refunded ?? 0) > (verdict.appRefundedCents ?? 0)
    )
      verdict = { ...verdict, check: CHECK.partRefund };
    if (verdict.kind === 'nothing') {
      nothingToShip++;
      continue;
    }
    if (verdict.kind === 'held') {
      held.push({ sessionId: session.id, reason: verdict.reason });
      continue;
    }
    rows.push([
      new Date(session.created * 1000).toISOString(),
      session.id,
      verdict.donationId ?? intent?.metadata?.donation_id ?? '',
      session.metadata?.pledge_token ?? intent?.metadata?.pledge_token ?? '',
      verdict.items,
      shipping?.name ?? session.customer_details?.name ?? '',
      shipping?.phone ?? '',
      address?.line1 ?? '',
      address?.line2 ?? '',
      address?.city ?? '',
      address?.postal_code ?? '',
      address?.state ?? '',
      address?.country ?? '',
      verdict.check ?? '',
    ]);
  }
  return { rows, held, nothingToShip };
}

/** Excel reads a CSV as UTF-8 only behind a byte order mark. Owner-only: it holds home addresses. */
export async function writeCsv(out: string, rows: string[][]) {
  const file = await open(out, 'w', 0o600);
  try {
    // The mode above applies only to a new file.
    await file.chmod(0o600);
    await file.writeFile(
      `\uFEFF${[COLUMNS, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`,
    );
  } finally {
    await file.close();
  }
}

async function main() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY is required');
  if (!process.env.DATABASE_URL)
    throw new Error('DATABASE_URL is required: the database of the app that took the payments');
  const from = utcDay(option('from'), false);
  const to = utcDay(option('to'), true);
  if (to < from) throw new Error('--to precedes --from');
  const out = option('out');
  console.log(`mode: ${/^(sk|rk)_live_/.test(key) ? 'LIVE' : 'test'}`);

  const { rows, held, nothingToShip } = await collectParcels(new Stripe(key), prisma, { from, to });
  await writeCsv(out, rows);
  const checks = (text: string) => rows.filter((row) => row.at(-1) === text).length;
  const unknown = checks(CHECK.unknown);
  const partRefunds = checks(CHECK.partRefund);
  console.log(`orders: ${rows.length} → ${out}`);
  if (unknown)
    console.log(
      `check: ${unknown} order(s) not recorded in the app — if that is all of them, DATABASE_URL is the wrong database`,
    );
  if (partRefunds)
    console.log(`check: ${partRefunds} order(s) partly refunded in Stripe — ask before packing`);
  if (held.length) {
    console.log(`held back: ${held.length} paid session(s) with goods that must not ship`);
    for (const { sessionId, reason } of held) console.log(`  ${sessionId}: ${reason}`);
  }
  if (nothingToShip) console.log(`skipped: ${nothingToShip} paid session(s) with nothing to ship`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main()
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
