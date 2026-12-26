/**
 * Warehouse export: one CSV row per **paid** pledge Checkout Session, listing the
 * items bought and the shipping address Stripe collected.
 *
 * The zero-amount line items are the purchased goods: this app writes one per
 * physical reward row, each with `reward_id`/`variant_id` product metadata
 * (ADR-0015). The priced "Donation to …" row is not an item and is skipped.
 *
 * The address exists only on the Stripe payment; it is written to this file and
 * never stored by the application (ADR-0002). Treat the CSV as personal data:
 * keep it off the repository and delete it when the warehouse is done.
 *
 * Usage (from the repo root):
 *   STRIPE_SECRET_KEY=rk_live_…  npm run export:warehouse --workspace server -- \
 *     --from=2026-12-01 --to=2026-12-24 --out=/tmp/warehouse.csv
 *
 * `--from` and `--to` are inclusive dates in ISO form (UTC days). Test-mode keys
 * export test payments; the run prints which mode it used.
 */
import { writeFile } from 'node:fs/promises';
import Stripe from 'stripe';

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
];

/** RFC 4180 quoting: quote a cell that holds a comma, quote or line break. */
function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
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

/**
 * The goods of one session: line items this app wrote with reward metadata.
 * Returns null when the pledge bought nothing that ships.
 */
async function goodsOf(stripe: Stripe, sessionId: string): Promise<string | null> {
  const items = await stripe.checkout.sessions.listLineItems(sessionId, {
    limit: 100,
    expand: ['data.price.product'],
  });
  const goods = items.data.flatMap((line) => {
    const product =
      line.price && typeof line.price.product === 'object' ? line.price.product : null;
    if (!product || !('metadata' in product) || !product.metadata?.reward_id) return [];
    return [`${line.quantity ?? 1}× ${line.description ?? product.name ?? 'item'}`];
  });
  return goods.length > 0 ? goods.join('; ') : null;
}

async function main() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY is required');
  const from = utcDay(option('from'), false);
  const to = utcDay(option('to'), true);
  if (to < from) throw new Error('--to precedes --from');
  const out = option('out');
  const stripe = new Stripe(key);
  console.log(`mode: ${/^(sk|rk)_live_/.test(key) ? 'LIVE' : 'test'}`);

  const rows: string[][] = [COLUMNS];
  let skippedNoItems = 0;
  for await (const session of stripe.checkout.sessions.list({
    created: { gte: from, lte: to },
    status: 'complete',
    limit: 100,
    expand: ['data.payment_intent'],
  })) {
    if (session.payment_status !== 'paid') continue;
    const items = await goodsOf(stripe, session.id);
    // A payment with no shipped goods (a digital-only pledge) is not a parcel.
    if (!items) {
      skippedNoItems++;
      continue;
    }
    const intent =
      session.payment_intent && typeof session.payment_intent === 'object'
        ? session.payment_intent
        : null;
    const shipping = intent?.shipping ?? null;
    const address = shipping?.address ?? null;
    rows.push([
      new Date(session.created * 1000).toISOString(),
      session.id,
      intent?.metadata?.donation_id ?? '',
      session.metadata?.pledge_token ?? intent?.metadata?.pledge_token ?? '',
      items,
      shipping?.name ?? session.customer_details?.name ?? '',
      shipping?.phone ?? '',
      address?.line1 ?? '',
      address?.line2 ?? '',
      address?.city ?? '',
      address?.postal_code ?? '',
      address?.state ?? '',
      address?.country ?? '',
    ]);
  }

  await writeFile(out, `${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`);
  console.log(`orders: ${rows.length - 1} → ${out}`);
  if (skippedNoItems)
    console.log(`skipped: ${skippedNoItems} paid session(s) with nothing to ship`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
