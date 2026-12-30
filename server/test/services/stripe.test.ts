import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  createCheckoutSession,
  createAuctionCheckoutSession,
  pledgeCheckoutRequest,
  verifyWebhook,
  isStripeConfigured,
  createPaymentRefund,
  listPaymentRefunds,
  tagPaymentIntentDonation,
  fitPaymentDescription,
  PAYMENT_DESCRIPTION_MAX,
} from '../../services/stripe.js';

const mocks = vi.hoisted(() => ({
  sessionsCreate: vi.fn(),
  constructEvent: vi.fn(),
  refundsCreate: vi.fn(),
  refundsList: vi.fn(),
  intentsUpdate: vi.fn(),
}));

vi.mock('stripe', () => ({
  default: class {
    checkout = { sessions: { create: mocks.sessionsCreate } };
    webhooks = { constructEvent: mocks.constructEvent };
    refunds = { create: mocks.refundsCreate, list: mocks.refundsList };
    paymentIntents = { update: mocks.intentsUpdate };
  },
}));

describe('stripe service', () => {
  const origKey = process.env.STRIPE_SECRET_KEY;
  const origSecret = process.env.STRIPE_WEBHOOK_SECRET;

  afterEach(() => {
    vi.clearAllMocks();
    if (origKey) process.env.STRIPE_SECRET_KEY = origKey;
    else delete process.env.STRIPE_SECRET_KEY;
    if (origSecret) process.env.STRIPE_WEBHOOK_SECRET = origSecret;
    else delete process.env.STRIPE_WEBHOOK_SECRET;
  });

  it('creates exactly the recorded item plus shipping with record-id key and exact metadata', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test';
    mocks.refundsCreate.mockResolvedValue({ id: 're_test', status: 'pending' });
    expect(
      await createPaymentRefund({
        refundId: 'record',
        donationId: 'donation',
        claimId: 'claim',
        paymentIntent: 'pi_test',
        itemCents: 300,
        shippingCents: 200,
      }),
    ).toMatchObject({ id: 're_test' });
    expect(mocks.refundsCreate).toHaveBeenCalledWith(
      {
        payment_intent: 'pi_test',
        amount: 500,
        metadata: { payment_refund_id: 'record', donation_id: 'donation', claim_id: 'claim' },
      },
      { idempotencyKey: 'record' },
    );
  });

  it('exhausts Stripe auto-pagination past two full pages; never truncates retry discovery or filters by age', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test';
    mocks.refundsList.mockImplementation(() =>
      (async function* () {
        for (let i = 0; i < 251; i++)
          yield { id: `re_${i}`, metadata: { payment_refund_id: i === 250 ? 'wanted' : 'other' } };
      })(),
    );
    const records = await listPaymentRefunds('pi_test');
    expect(records).toHaveLength(251);
    expect(records.at(-1)).toMatchObject({
      id: 're_250',
      metadata: { payment_refund_id: 'wanted' },
    });
    expect(mocks.refundsList).toHaveBeenCalledWith({ payment_intent: 'pi_test', limit: 100 });
  });

  it('isStripeConfigured is false without a secret key', () => {
    delete process.env.STRIPE_SECRET_KEY;
    expect(isStripeConfigured()).toBe(false);
  });

  it('isStripeConfigured is true with a secret key', () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test';
    expect(isStripeConfigured()).toBe(true);
  });

  it('createCheckoutSession throws without a key', async () => {
    delete process.env.STRIPE_SECRET_KEY;
    await expect(
      createCheckoutSession({
        pledgeToken: 'tok',
        amountCents: 100,
        expiresAt: new Date(Date.now() + 7200000),
      }),
    ).rejects.toThrow('STRIPE_SECRET_KEY is not configured');
  });

  it('createCheckoutSession creates a session when configured', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test';
    mocks.sessionsCreate.mockResolvedValue({ id: 'cs_1', url: 'https://checkout.stripe.com' });

    const result = await createCheckoutSession({
      pledgeToken: 'tok',
      amountCents: 1000,
      expiresAt: new Date(Date.now() + 7200000),
    });

    expect(result.id).toBe('cs_1');
    expect(result.url).toBe('https://checkout.stripe.com');
    expect(mocks.sessionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({ client_reference_id: 'tok' }),
      { idempotencyKey: 'tok' },
    );
  });

  it('pledgeCheckoutRequest names the Event in the charged line item (#401)', () => {
    const request = pledgeCheckoutRequest({
      pledgeToken: 'tok',
      amountCents: 2500,
      expiresAt: new Date(Date.now() + 7200000),
      eventName: 'ESA Summer 2025',
    });
    expect(request.line_items).toEqual([
      {
        quantity: 1,
        price_data: {
          currency: 'usd',
          unit_amount: 2500,
          product_data: { name: 'Donation to ESA Summer 2025' },
        },
      },
    ]);
  });

  it('pledgeCheckoutRequest omits the description when a pledge bought nothing', () => {
    const request = pledgeCheckoutRequest({
      pledgeToken: 'tok',
      amountCents: 2500,
      expiresAt: new Date(Date.now() + 7200000),
    });
    expect(request.line_items).toEqual([
      {
        quantity: 1,
        price_data: {
          currency: 'usd',
          unit_amount: 2500,
          product_data: { name: 'Donation' },
        },
      },
    ]);
    expect(request.payment_intent_data).toEqual({ metadata: { pledge_token: 'tok' } });
  });

  it('carries the shipping list in the line item and on the PaymentIntent', () => {
    // The line item and the PaymentIntent share one shipping list.
    const description = '2× Summer T-Shirt (size=Large)';
    const request = pledgeCheckoutRequest({
      pledgeToken: 'tok',
      amountCents: 2500,
      expiresAt: new Date(Date.now() + 7200000),
      eventName: 'ESA Summer 2025',
      description,
    });
    expect(request.line_items).toEqual([
      {
        quantity: 1,
        price_data: {
          currency: 'usd',
          unit_amount: 2500,
          product_data: { name: 'Donation to ESA Summer 2025', description },
        },
      },
    ]);
    // The payment itself, not only the Session, must say what was bought.
    expect(request.payment_intent_data).toEqual({
      metadata: { pledge_token: 'tok' },
      description,
    });
  });

  it('adds one zero-amount line item per shippable row, with ids for reports', () => {
    const description = '2× Summer T-Shirt (size=Large)';
    const request = pledgeCheckoutRequest({
      pledgeToken: 'tok',
      amountCents: 2500,
      expiresAt: new Date(Date.now() + 7200000),
      eventName: 'ESA Summer 2025',
      items: [
        {
          label: 'Summer T-Shirt (size=Large)',
          quantity: 2,
          rewardId: 'reward-1',
          variantId: 'variant-1',
        },
        { label: 'Pin Set', quantity: 1, rewardId: 'reward-2', variantId: null },
      ],
      description,
    });
    expect(request.line_items).toEqual([
      {
        quantity: 2,
        price_data: {
          currency: 'usd',
          unit_amount: 0,
          product_data: {
            name: 'Summer T-Shirt (size=Large)',
            metadata: { reward_id: 'reward-1', variant_id: 'variant-1' },
          },
        },
      },
      {
        quantity: 1,
        price_data: {
          currency: 'usd',
          unit_amount: 0,
          product_data: { name: 'Pin Set', metadata: { reward_id: 'reward-2' } },
        },
      },
      {
        quantity: 1,
        price_data: {
          currency: 'usd',
          unit_amount: 2500,
          product_data: { name: 'Donation to ESA Summer 2025', description },
        },
      },
    ]);
    // The rows are structure at zero price; the donation row alone carries the
    // charge, so Stripe's amount_total is exactly the confirmed new money.
    const total = request.line_items!.reduce(
      (sum, line) => sum + (line.price_data?.unit_amount ?? 0) * (line.quantity ?? 1),
      0,
    );
    expect(total).toBe(2500);
  });

  it('never sends Stripe a description longer than its limit', () => {
    const long = 'a'.repeat(PAYMENT_DESCRIPTION_MAX + 50);
    expect(Array.from(fitPaymentDescription(long))).toHaveLength(PAYMENT_DESCRIPTION_MAX);
    expect(fitPaymentDescription(long).endsWith('…')).toBe(true);
    expect(fitPaymentDescription('short')).toBe('short');
  });

  it('tags the PaymentIntent with the recorded donation id', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test';
    await tagPaymentIntentDonation('pi_test', 'donation-1');
    expect(mocks.intentsUpdate).toHaveBeenCalledWith('pi_test', {
      metadata: { donation_id: 'donation-1' },
    });
  });

  it('tagPaymentIntentDonation throws without a key', async () => {
    delete process.env.STRIPE_SECRET_KEY;
    await expect(tagPaymentIntentDonation('pi_test', 'donation-1')).rejects.toThrow(
      'STRIPE_SECRET_KEY is not configured',
    );
  });

  it('verifyWebhook parses raw JSON when no secret is set', async () => {
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;

    const evt = await verifyWebhook(
      Buffer.from('{"type":"checkout.session.completed"}'),
      undefined,
    );
    expect(evt.type).toBe('checkout.session.completed');
  });

  it.each([
    ['both unset', '', ''],
    ['the webhook secret unset', 'sk_test', ''],
    ['the API key unset', '', 'whsec_test'],
  ])('verifyWebhook rejects unsigned events in production with %s', async (_case, key, secret) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('STRIPE_SECRET_KEY', key);
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', secret);
    try {
      await expect(
        verifyWebhook(Buffer.from('{"type":"checkout.session.completed"}'), undefined),
      ).rejects.toThrow('Stripe webhook verification is not configured');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('verifyWebhook delegates to constructEvent when a secret is set', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test';
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    mocks.constructEvent.mockReturnValue({ type: 'checkout.session.completed' });

    const evt = await verifyWebhook(Buffer.from('{}'), 'sig');

    expect(evt.type).toBe('checkout.session.completed');
    expect(mocks.constructEvent).toHaveBeenCalled();
  });

  it('createAuctionCheckoutSession throws without a key', async () => {
    delete process.env.STRIPE_SECRET_KEY;
    await expect(
      createAuctionCheckoutSession({
        amountCents: 1000,
        email: 'bidder@example.com',
        expiresAt: new Date(Date.now() + 3_600_000),
        metadata: { auction_id: 'a1' },
      }),
    ).rejects.toThrow('STRIPE_SECRET_KEY is not configured');
  });

  it('createAuctionCheckoutSession creates a session with the auction metadata', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test';
    mocks.sessionsCreate.mockResolvedValue({
      id: 'cs_auction_1',
      url: 'https://checkout.stripe.com/a1',
    });

    const result = await createAuctionCheckoutSession({
      amountCents: 1500,
      email: 'bidder@example.com',
      expiresAt: new Date(Date.now() + 3_600_000),
      metadata: { auction_id: 'a1' },
    });

    expect(result.id).toBe('cs_auction_1');
    expect(result.url).toBe('https://checkout.stripe.com/a1');
    expect(mocks.sessionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: { auction_id: 'a1' },
        customer_email: 'bidder@example.com',
      }),
    );
  });

  it('createAuctionCheckoutSession requests shipping address collection for physical items', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test';
    process.env.STRIPE_SHIPPING_RATE_ID = 'shr_test';
    mocks.sessionsCreate.mockResolvedValue({
      id: 'cs_auction_2',
      url: 'https://checkout.stripe.com/a2',
    });

    await createAuctionCheckoutSession({
      amountCents: 1500,
      email: 'bidder@example.com',
      requiresShipping: true,
      expiresAt: new Date(Date.now() + 3_600_000),
      metadata: { auction_id: 'a2' },
    });

    expect(mocks.sessionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        shipping_address_collection: expect.any(Object),
        shipping_options: [{ shipping_rate: 'shr_test' }],
      }),
    );
    delete process.env.STRIPE_SHIPPING_RATE_ID;
  });

  it('createAuctionCheckoutSession clamps expires_at within Stripe Checkout limits', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test';
    mocks.sessionsCreate.mockResolvedValue({
      id: 'cs_auction_3',
      url: 'https://checkout.stripe.com/a3',
    });

    // Far beyond the 24h max — should be clamped, not passed through verbatim.
    await createAuctionCheckoutSession({
      amountCents: 1500,
      email: 'bidder@example.com',
      expiresAt: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
      metadata: { auction_id: 'a3' },
    });

    const call = mocks.sessionsCreate.mock.calls[0]![0] as { expires_at: number };
    const nowSec = Math.floor(Date.now() / 1000);
    expect(call.expires_at).toBeLessThanOrEqual(nowSec + 86_400);
  });
});
