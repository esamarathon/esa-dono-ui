import Stripe from 'stripe';

/**
 * Stripe service. Wraps the Stripe SDK behind a narrow, stable interface so the
 * rest of the app does not depend on SDK details. Falls back to a degraded (no-op)
 * mode when STRIPE_SECRET_KEY is unset, so local dev and tests run without Stripe.
 */

function getStripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  return new Stripe(key);
}

export interface CheckoutItem {
  /** Reward title plus its option values: `Race Tee (colour=Black, size=Large)`. */
  label: string;
  quantity: number;
  rewardId: string;
  variantId: string | null;
}

export interface CreateCheckoutOptions {
  pledgeToken: string;
  amountCents: number;
  email?: string | null;
  requiresShipping?: boolean;
  expiresAt: Date;
  /** Event name for the receipt line item: "Donation to <Event name>" (#401). */
  eventName?: string | null;
  /** Shippable rows, one per physical reward line (ADR-0015). */
  items?: readonly CheckoutItem[];
  /** Shipping list text for the PaymentIntent; rendered from `items`. */
  description?: string | null;
}

/**
 * Stripe's hard limit for a PaymentIntent description. The line item's
 * `product_data.description` allows 40,000 characters, but one text fills both
 * fields, so this limit binds. A cut keeps the payment creatable and marks itself
 * with "…"; the claim records stay complete in the database.
 */
export const PAYMENT_DESCRIPTION_MAX = 1000;

/** Cut on code points, and say so: a silent cut reads as a complete item list. */
export function fitPaymentDescription(text: string): string {
  const characters = Array.from(text);
  if (characters.length <= PAYMENT_DESCRIPTION_MAX) return text;
  return `${characters.slice(0, PAYMENT_DESCRIPTION_MAX - 1).join('')}…`;
}

export interface CreateCheckoutResult {
  id: string;
  url: string | null;
}

/**
 * Create a hosted Checkout Session for a pledge.
 * The pledge token is carried in client_reference_id, in the Session metadata and
 * on the PaymentIntent for deterministic linkage on the completed webhook and in
 * the Stripe dashboard.
 *
 * `description` is the shipping list: the physical rewards and their options, shown
 * under the charged line item and copied to the PaymentIntent, so a packer can read
 * what to send from the Stripe dashboard. `items` adds one line item per shippable
 * reward row as well, at zero price: wallet funding and proportional top-ups mean
 * item prices do not add up to the charged total, so the money stays on the single
 * "Donation to <Event>" line and Stripe never displays a false sum (ADR-0015).
 *
 * When `requiresShipping` is true, Stripe collects a shipping address and adds
 * a shipping charge via the ShippingRate referenced by STRIPE_SHIPPING_RATE_ID.
 * This forces the physical-item cart through Checkout even when wallet balance
 * would otherwise cover the pledge, so a shipping address is always captured.
 */
export function pledgeCheckoutRequest({
  pledgeToken,
  amountCents,
  email,
  expiresAt,
  requiresShipping = false,
  eventName,
  items = [],
  description,
}: CreateCheckoutOptions): Stripe.Checkout.SessionCreateParams {
  const currency = process.env.STRIPE_CURRENCY || 'usd';
  const baseUrl = process.env.APP_BASE_URL || 'http://localhost:5173';
  const shippingRateId = process.env.STRIPE_SHIPPING_RATE_ID || '';
  const allowedCountries = (process.env.STRIPE_SHIPPING_ALLOWED_COUNTRIES || 'US')
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);

  return {
    mode: 'payment',
    line_items: [
      // One row per shippable reward line, at zero price: the rows are packer and
      // report structure, never price claims. The ids make a Stripe-side report of
      // purchased items joinable to the shipping address on the same payment.
      ...items.map((item) => ({
        quantity: item.quantity,
        price_data: {
          currency,
          unit_amount: 0,
          product_data: {
            name: item.label,
            metadata: {
              reward_id: item.rewardId,
              ...(item.variantId ? { variant_id: item.variantId } : {}),
            },
          },
        },
      })),
      {
        quantity: 1,
        price_data: {
          currency,
          unit_amount: amountCents,
          product_data: {
            name: eventName ? `Donation to ${eventName}` : 'Donation',
            ...(description ? { description } : {}),
          },
        },
      },
    ],
    client_reference_id: pledgeToken,
    metadata: { pledge_token: pledgeToken },
    payment_intent_data: {
      metadata: { pledge_token: pledgeToken },
      ...(description ? { description } : {}),
    },
    customer_email: email || undefined,
    success_url: `${baseUrl}/pledge/${pledgeToken}`,
    cancel_url: `${baseUrl}/pledge/${pledgeToken}?cancelled=1`,
    expires_at: Math.floor(expiresAt.getTime() / 1000),
    after_expiration: { recovery: { enabled: false } },
    ...(requiresShipping
      ? {
          shipping_address_collection: { allowed_countries: allowedCountries },
          shipping_options: shippingRateId ? [{ shipping_rate: shippingRateId }] : undefined,
        }
      : {}),
  };
}

/** Frozen parameters and the token key are reused verbatim after an uncertain create. */
export async function createCheckoutSession(
  options: CreateCheckoutOptions,
  request = pledgeCheckoutRequest(options),
): Promise<CheckoutSession> {
  const stripe = getStripe();
  if (!stripe) throw new Error('STRIPE_SECRET_KEY is not configured');
  return stripe.checkout.sessions.create(request, { idempotencyKey: options.pledgeToken });
}

export type CheckoutSession = Pick<Stripe.Checkout.Session, 'id' | 'status' | 'payment_status'> &
  Partial<
    Pick<
      Stripe.Checkout.Session,
      | 'amount_total'
      | 'customer_email'
      | 'customer_details'
      | 'metadata'
      | 'client_reference_id'
      | 'total_details'
      | 'payment_intent'
      | 'recovered_from'
      | 'expires_at'
      | 'url'
    >
  >;

export async function retrieveCheckoutSession(id: string): Promise<CheckoutSession> {
  const stripe = getStripe();
  if (!stripe) throw new Error('STRIPE_SECRET_KEY is not configured');
  return stripe.checkout.sessions.retrieve(id, { expand: ['payment_intent'] });
}

export async function expireCheckoutSession(id: string): Promise<CheckoutSession> {
  const stripe = getStripe();
  if (!stripe) throw new Error('STRIPE_SECRET_KEY is not configured');
  return stripe.checkout.sessions.expire(id);
}

/** Recover a lost id without replaying a possibly pruned idempotency key. */
export async function findPledgeCheckoutSessions(
  token: string,
  requestedAt: Date,
): Promise<CheckoutSession[]> {
  const stripe = getStripe();
  if (!stripe) throw new Error('STRIPE_SECRET_KEY is not configured');
  const sessions: CheckoutSession[] = [];
  for await (const session of stripe.checkout.sessions.list({
    created: {
      gte: Math.floor(requestedAt.getTime() / 1000) - 60,
      lte: Math.floor(requestedAt.getTime() / 1000) + 86400,
    },
    limit: 100,
  })) {
    if (
      session.client_reference_id === token &&
      session.metadata?.pledge_token === token &&
      !session.recovered_from
    )
      sessions.push(session);
  }
  return sessions;
}

export type PaymentRefundReceipt = Pick<
  Stripe.Refund,
  'id' | 'amount' | 'payment_intent' | 'metadata' | 'status'
> &
  Pick<Partial<Stripe.Refund>, 'failure_reason'>;

export interface PaymentRefundRequest {
  refundId: string;
  donationId: string;
  claimId: string;
  paymentIntent: string;
  itemCents: number;
  shippingCents: number;
}

export async function createPaymentRefund(
  input: PaymentRefundRequest,
): Promise<PaymentRefundReceipt> {
  const stripe = getStripe();
  if (!stripe) throw new Error('STRIPE_SECRET_KEY is not configured');
  return stripe.refunds.create(
    {
      payment_intent: input.paymentIntent,
      amount: input.itemCents + input.shippingCents,
      metadata: {
        payment_refund_id: input.refundId,
        donation_id: input.donationId,
        claim_id: input.claimId,
      },
    },
    { idempotencyKey: input.refundId },
  );
}

/**
 * Bind the recorded donation to its Stripe payment. The donation row exists only
 * after intake, so this runs after the verified paid notification, never at
 * Session creation. Stripe merges metadata keys, which keeps `pledge_token` and
 * makes a repeated write the same value.
 */
export async function tagPaymentIntentDonation(
  paymentIntent: string,
  donationId: string,
): Promise<void> {
  const stripe = getStripe();
  if (!stripe) throw new Error('STRIPE_SECRET_KEY is not configured');
  await stripe.paymentIntents.update(paymentIntent, { metadata: { donation_id: donationId } });
}

/** Auto-pagination is exhaustive, with no age window or silent first-page limit. */
export async function listPaymentRefunds(paymentIntent: string): Promise<PaymentRefundReceipt[]> {
  const stripe = getStripe();
  if (!stripe) throw new Error('STRIPE_SECRET_KEY is not configured');
  const refunds: PaymentRefundReceipt[] = [];
  for await (const refund of stripe.refunds.list({ payment_intent: paymentIntent, limit: 100 }))
    refunds.push(refund);
  return refunds;
}

/** A transport timeout, rate limit or 5xx is NOT evidence that no refund exists. */
export function isDefiniteRefundRejection(error: unknown): boolean {
  return (
    error instanceof Stripe.errors.StripeInvalidRequestError &&
    error.statusCode !== undefined &&
    error.statusCode >= 400 &&
    error.statusCode < 500 &&
    error.statusCode !== 409 &&
    error.statusCode !== 429
  );
}

export interface CreateAuctionCheckoutOptions {
  amountCents: number;
  email: string;
  requiresShipping?: boolean;
  expiresAt: Date;
  metadata: Record<string, string>;
}

/**
 * Create a Checkout Session for a single step of an auction's payment
 * cascade. Unlike the donation/pledge flow, there is no pledge_token — the
 * session is linked back to the auction purely via `metadata.auction_id`,
 * read by the webhook on both `checkout.session.completed` (settlement) and
 * `checkout.session.expired` (cascade advance).
 *
 * `requiresShipping` mirrors the pledge flow's PHYSICAL-item handling:
 * Stripe collects the shipping address natively on its own hosted page and
 * charges the configured shipping rate — the address never reaches this
 * application or its database.
 */
export async function createAuctionCheckoutSession({
  amountCents,
  email,
  requiresShipping = false,
  expiresAt,
  metadata,
}: CreateAuctionCheckoutOptions): Promise<CreateCheckoutResult> {
  const stripe = getStripe();
  if (!stripe) {
    throw new Error('STRIPE_SECRET_KEY is not configured');
  }

  const currency = process.env.STRIPE_CURRENCY || 'usd';
  const baseUrl = process.env.APP_BASE_URL || 'http://localhost:5173';
  const shippingRateId = process.env.STRIPE_SHIPPING_RATE_ID || '';
  const allowedCountries = (process.env.STRIPE_SHIPPING_ALLOWED_COUNTRIES || 'US')
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);

  // Stripe caps Checkout Session expires_at at 24h out and requires at
  // least 30 minutes; clamp defensively in case a caller passes something
  // outside that window.
  const nowSec = Math.floor(Date.now() / 1000);
  const requestedSec = Math.floor(expiresAt.getTime() / 1000);
  const expiresAtSec = Math.min(Math.max(requestedSec, nowSec + 1800), nowSec + 86_400);

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency,
          unit_amount: amountCents,
          product_data: { name: 'Auction winning bid' },
        },
      },
    ],
    metadata,
    customer_email: email,
    expires_at: expiresAtSec,
    success_url: `${baseUrl}/`,
    cancel_url: `${baseUrl}/`,
    ...(requiresShipping
      ? {
          shipping_address_collection: { allowed_countries: allowedCountries },
          shipping_options: shippingRateId ? [{ shipping_rate: shippingRateId }] : undefined,
        }
      : {}),
  });

  return { id: session.id, url: session.url };
}

/**
 * Verify an inbound Stripe webhook signature. Returns the parsed event.
 * Outside production, when Stripe is not fully configured, verification is skipped
 * and the raw body is parsed directly (local/test escape hatch). In production an
 * event that cannot be verified is rejected: the route is public.
 */
export async function verifyWebhook(
  rawBody: Buffer,
  signature: string | string[] | undefined,
): Promise<Stripe.Event> {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const stripe = getStripe();
  if (secret && stripe) {
    return stripe.webhooks.constructEvent(
      rawBody,
      typeof signature === 'string' ? signature : '',
      secret,
    );
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'Stripe webhook verification is not configured: set STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET',
    );
  }
  return JSON.parse(rawBody.toString()) as Stripe.Event;
}

/**
 * True when Stripe is configured (a secret key is present). Used to decide
 * whether a checkout flow can proceed or must degrade.
 */
export function isStripeConfigured(): boolean {
  return !!process.env.STRIPE_SECRET_KEY;
}
