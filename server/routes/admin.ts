import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { pledgePaymentState } from '../services/pledge.js';
import crypto from 'crypto';
import {
  MIN_SPEND_CENTS,
  DONATION_STATUSES,
  ADMIN_ADJUSTMENT_TYPES,
  isServiceTokenScope,
  type DonationStatus,
  type ServiceTokenScope,
} from '@dono/shared';
import prisma from '../lib/prisma.js';
import { readAccountingStatsTx } from '../services/accountingStats.js';
import {
  readStaffDonationTx,
  readStaffDonationsTx,
  readStaffClaimsTx,
  donationActionReasonsTx,
  incentiveAllocationTx,
} from '../services/staffRead.js';
import { readPoolCreditSummaryTx } from '../services/poolCredit.js';
import { readRewardFundingTx } from '../services/poolAccounting.js';
import { mountIdentityRoutes } from './identityRoutes.js';
import { mountIncentiveRoutes } from './incentiveRoutes.js';
import { assignDonationChannel } from '../services/routing.js';
import { handle, sendError } from '../lib/httpError.js';
import { previewEventEndTx, endEventTx, undoEventEndTx } from '../services/eventEnd.js';
import { adminAuth } from '../middleware/adminAuth.js';
import { requireAdminOperator, requireScope } from '../middleware/requireScope.js';
import {
  createServiceToken,
  getServiceTokenByName,
  listServiceTokens,
  revokeServiceToken,
  rotateServiceToken,
} from '../lib/serviceTokens.js';
import { deleteUploadByUrl } from '../lib/uploads.js';
import { intakeDonation } from '../services/donation.js';
import { reconcilePledge } from '../services/checkout.js';
import {
  previewPaymentRefundTx,
  requestPaymentRefund,
  listPaymentRefundsTx,
  getPaymentRefundTx,
  retryPaymentRefund,
  resolvePaymentRefundItem,
  resolvePaymentRefundShipping,
} from '../services/paymentRefund.js';
import { updatePollOption, reverseAndDeactivate } from '../services/incentiveLifecycle.js';
import { setDonationStatusTx, previewDonationReversalTx } from '../services/reversal.js';
import {
  acknowledgeChargebackClaimTx,
  previewSpendReversalTx,
  reverseSpendTx,
  setClaimStatusTx,
} from '../services/spendReversal.js';
import {
  previewIncentiveReversalTx,
  refundTargetContributions,
  refundPollOptionVotes,
} from '../services/incentiveReversal.js';
import { adjustWalletCreditTx, sweepWalletCreditsTx } from '../services/walletAdjust.js';
import {
  createMilestone,
  deleteMilestone,
  listMilestones,
  patchMilestone,
  updateMilestone,
} from '../services/milestones.js';
import { invalidateFlagCache } from '../services/featureFlags.js';
import {
  applyFeedbackUpdate,
  countOpenFeedback,
  loadFeedbackItem,
  loadFeedbackQueue,
  markFeedbackSeen,
  parseFeedbackUpdate,
  parseQueueFilter,
  FEEDBACK_UPDATE_ERRORS,
} from '../services/feedbackQueue.js';
import { readFeedbackFile } from '../services/feedbackStorage.js';
import { TOKEN_TTL_MS } from '../config.js';
import { withWebhooks } from '../services/webhooks/outbox.js';
import { wakeDispatcher } from '../services/webhooks/dispatcher.js';
import {
  toDestinationResponse,
  resolveAmqpUrlUpdate,
} from '../services/webhooks/destinationResponse.js';
import {
  isWebhookMessageType,
  PAYLOAD_FORMATS,
  TILTIFY_DEFAULT_EXCHANGE,
} from '../services/webhooks/delivery.js';

const router = Router();
router.use(adminAuth);

// Stats
router.get('/stats', requireScope('admin:stats'), async (_req, res) => {
  const stats = await prisma.$transaction((tx) => readAccountingStatsTx(tx));
  res.json(stats.admin);
});

// Channels and Events (routes/identityRoutes.ts)
mountIdentityRoutes(router, 'admin');

// Rewards, polls, targets and auctions shared with moderators (routes/incentiveRoutes.ts)
mountIncentiveRoutes(router, 'admin');

// Admin-only: deliberately outside the shared identity mount.
router.get(
  '/events/:id/end-preview',
  requireScope('admin:events'),
  handle('[admin/events]', async (req, res) => {
    res.json(await prisma.$transaction((tx) => previewEventEndTx(tx, req.params.id!)));
  }),
);
router.get(
  '/events/:id/undo-end-preview',
  requireScope('admin:events'),
  handle('[admin/events]', async (req, res) => {
    res.json(await prisma.$transaction((tx) => previewEventEndTx(tx, req.params.id!, true)));
  }),
);
router.post(
  '/events/:id/end',
  requireScope('admin:events'),
  handle('[admin/events]', async (req, res) => {
    res.json(
      await prisma.$transaction((tx) =>
        endEventTx(tx, req.params.id!, req.body?.slug, req.donor?.email || 'admin'),
      ),
    );
  }),
);
router.post(
  '/events/:id/undo-end',
  requireScope('admin:events'),
  handle('[admin/events]', async (req, res) => {
    res.json(
      await prisma.$transaction((tx) =>
        undoEventEndTx(tx, req.params.id!, req.body?.slug, req.donor?.email || 'admin'),
      ),
    );
  }),
);

// Donations
router.get('/donations', requireScope('admin:donations'), async (req, res) => {
  const { status } = req.query;
  const statuses = typeof status === 'string' ? status.split(',').filter(Boolean) : [];
  if (statuses.some((s) => !DONATION_STATUSES.includes(s as DonationStatus))) {
    return res.status(400).json({ error: 'Invalid status filter' });
  }
  const donations = await prisma.donation.findMany({
    where: statuses.length > 0 ? { status: { in: statuses } } : undefined,
    include: {
      donor: { select: { email: true } },
      channel: { select: { id: true, name: true, slug: true, event_id: true } },
    },
    orderBy: { created_at: 'desc' },
  });
  const staff = await prisma.$transaction((tx) =>
    readStaffDonationsTx(
      tx,
      donations.map((donation) => donation.id),
    ),
  );
  res.json(donations.map((donation, i) => ({ ...donation, ...staff[i], donor: donation.donor })));
});
router.get(
  '/donations/:id',
  requireScope('admin:donations'),
  handle('[admin/donation]', async (req, res) => {
    const detail = await prisma.$transaction(async (tx) => ({
      ...(await readStaffDonationTx(tx, req.params.id!)),
      action_disabled_reasons: await donationActionReasonsTx(tx, req.params.id!),
    }));
    const donor = await prisma.donor.findUnique({
      where: { id: detail.donor_id },
      select: { email: true },
    });
    res.json({ ...detail, donor });
  }),
);

/**
 * PATCH /admin/donations/:id/channel (PRD-0002 §E6)
 * Assign an unassigned donation to a Channel (and so its Event), then publish it.
 */
router.patch('/donations/:id/channel', requireScope('admin:donations'), async (req, res) => {
  try {
    res.json(await assignDonationChannel(req.params.id, req.body?.channel_id));
  } catch (e) {
    sendError(res, e, '[donations]');
  }
});

/**
 * PATCH /admin/donations/:id/status (#63)
 * The common module applies the pooled/NULL-D legacy Wallet refund or chargeback
 * rule, reverses allocations and publishes atomically. Both statuses are terminal.
 */

router.get('/donations/:id/reversal-preview', requireScope('admin:donations'), async (req, res) => {
  const { status } = req.query;
  if (status !== 'REFUNDED' && status !== 'CHARGEBACK')
    return res.status(400).json({ error: 'Invalid status' });
  try {
    res.json(
      await prisma.$transaction((tx) => previewDonationReversalTx(tx, req.params.id, status)),
    );
  } catch (e) {
    sendError(res, e, '[admin/donations/reversal-preview]');
  }
});

// Terminal statuses a staff reversal can set (#63).
const REVERSAL_STATUSES: readonly DonationStatus[] = ['REFUNDED', 'CHARGEBACK'];

router.patch('/donations/:id/status', requireScope('admin:donations'), async (req, res) => {
  const { status, reason } = req.body;
  if (!REVERSAL_STATUSES.includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }

  try {
    const updated = await withWebhooks((tx, _emit, publisher) =>
      setDonationStatusTx(tx, req.params.id, status, reason, 'admin', publisher),
    );
    const donor = await prisma.donor.findUnique({
      where: { id: updated.donor_id },
      select: { email: true },
    });
    res.json({ ...updated, donor });
  } catch (e) {
    sendError(res, e, '[admin/donations/status]');
  }
});

// Claims
router.get('/claims', requireScope('admin:claims'), async (req, res) => {
  const claims = await prisma.$transaction((tx) => readStaffClaimsTx(tx));
  const donors = await prisma.donor.findMany({
    where: { id: { in: claims.map((c) => c.donor_id) } },
    select: { id: true, email: true },
  });
  const identities = new Map(donors.map((d) => [d.id, { email: d.email }]));
  res.json(claims.map((claim) => ({ ...claim, donor: identities.get(claim.donor_id) })));
});

router.patch('/claims/:id', requireScope('admin:claims'), async (req, res) => {
  const { status } = req.body;
  if (!['PENDING', 'FULFILLED'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }
  try {
    const claim = await withWebhooks((tx, _emit, publisher) =>
      setClaimStatusTx(tx, req.params.id, status, publisher),
    );
    const donor = await prisma.donor.findUnique({
      where: { id: claim.donor_id },
      select: { email: true },
    });
    res.json({ ...claim, donor });
  } catch (e) {
    sendError(res, e, '[admin/claims/status]');
  }
});

router.post(
  '/claims/:id/acknowledge-chargeback',
  requireScope('admin:claims'),
  async (req, res) => {
    try {
      res.json(
        await withWebhooks((tx) =>
          acknowledgeChargebackClaimTx(
            tx,
            req.params.id,
            req.donor?.email ?? 'admin',
            req.body?.note,
          ),
        ),
      );
    } catch (e) {
      sendError(res, e, '[admin/claims/acknowledge-chargeback]');
    }
  },
);

// Payment refunds are admin-only, never mounted on identity/moderator routers.
router.get(
  '/claims/:id/payment-refund-preview',
  requireScope('admin:payment-refunds'),
  handle('[admin/payment-refunds]', async (req, res) => {
    res.json(await prisma.$transaction((tx) => previewPaymentRefundTx(tx, req.params.id!)));
  }),
);
router.post(
  '/claims/:id/payment-refund',
  requireScope('admin:payment-refunds'),
  handle('[admin/payment-refunds]', async (req, res) => {
    res.json(await requestPaymentRefund(req.params.id!, req.donor?.email || 'admin'));
  }),
);
router.get(
  '/payment-refunds',
  requireScope('admin:payment-refunds'),
  handle('[admin/payment-refunds]', async (req, res) => {
    const { status, donation_id } = req.query;
    if (
      (status !== undefined && typeof status !== 'string') ||
      (donation_id !== undefined && typeof donation_id !== 'string')
    )
      return res.status(400).json({ error: 'Invalid Payment refund filter' });
    res.json(
      await prisma.$transaction((tx) =>
        listPaymentRefundsTx(tx, {
          status,
          donation_id,
          offset: req.query.offset === undefined ? undefined : Number(req.query.offset),
          limit: req.query.limit === undefined ? undefined : Number(req.query.limit),
        }),
      ),
    );
  }),
);
router.get(
  '/payment-refunds/:id',
  requireScope('admin:payment-refunds'),
  handle('[admin/payment-refunds]', async (req, res) => {
    res.json(await prisma.$transaction((tx) => getPaymentRefundTx(tx, req.params.id!)));
  }),
);
router.post(
  '/payment-refunds/:id/retry',
  requireScope('admin:payment-refunds'),
  handle('[admin/payment-refunds]', async (req, res) => {
    res.json(await retryPaymentRefund(req.params.id!));
  }),
);
router.post(
  '/payment-refunds/:id/resolve-item',
  requireScope('admin:payment-refunds'),
  handle('[admin/payment-refunds]', async (req, res) => {
    res.json(
      await resolvePaymentRefundItem(
        req.params.id!,
        req.body?.resolution,
        req.donor?.email || 'admin',
      ),
    );
  }),
);
router.post(
  '/payment-refunds/:id/resolve-shipping',
  requireScope('admin:payment-refunds'),
  handle('[admin/payment-refunds]', async (req, res) => {
    res.json(
      await resolvePaymentRefundShipping(
        req.params.id!,
        req.body?.resolution,
        req.donor?.email || 'admin',
      ),
    );
  }),
);

// Rewards CRUD
// Add donation (manual entry for real donations received externally, e.g.
// HEKATHON — #62; also doubles as the dev/test "simulate donation" tool).
router.post('/simulate-donation', requireScope('admin:simulate-donation'), async (req, res) => {
  try {
    const {
      email,
      donor_name,
      amount_cents,
      comment,
      pledge_token,
      channel_id,
      event_id,
      external_id,
      occurred_at,
      send_email,
    } = req.body;
    const cents = Number(amount_cents);
    if (!email || !Number.isInteger(cents) || cents < MIN_SPEND_CENTS) {
      return res
        .status(400)
        .json({ error: `email and amount_cents (min ${MIN_SPEND_CENTS}) required` });
    }

    let occurredAt: Date | null = null;
    if (occurred_at) {
      const parsed = new Date(occurred_at);
      if (isNaN(parsed.getTime())) {
        return res.status(400).json({ error: 'occurred_at must be a valid date' });
      }
      occurredAt = parsed;
    }

    // A caller-supplied external_id lets an admin record a real donation
    // received on another platform using that platform's own reference (for
    // dedup/traceability) instead of an opaque auto-generated id. Falls back
    // to a fresh sim-<uuid> for plain dev/test simulations, matching prior
    // behavior.
    let externalId: string;
    if (external_id != null) {
      externalId = String(external_id).trim();
      if (!externalId) {
        return res.status(400).json({ error: 'external_id must not be empty when provided' });
      }
    } else {
      externalId = `sim-${crypto.randomUUID()}`;
    }

    const result = await intakeDonation({
      source: 'admin',
      externalId,
      email,
      donorName: donor_name || 'Anonymous',
      amountCents: cents,
      comment: comment || null,
      pledgeToken: pledge_token || null,
      channelId: channel_id || null,
      eventId: event_id || null,
      occurredAt,
      // Synthetic donors (simulator runs) have undeliverable addresses; only
      // the caller suppresses mail — real external entries still get a link.
      sendEmail: send_email !== false,
    });
    if ('duplicate' in result) {
      return res
        .status(409)
        .json({ error: `A donation with external_id "${externalId}" already exists` });
    }
    res.json({
      success: true,
      // The donor's live session credential. An existing donor may be an ADMIN, so
      // a Service token never receives it (ADR-0016 Decision 4).
      ...(req.credential?.kind === 'service-token' ? {} : { token: result.token }),
      donor: {
        id: result.donor.id,
        email: result.donor.email,
        balance_remaining: result.donor.balance_remaining,
      },
      pledge: result.pledge || null,
      donation: {
        id: result.donation.id,
        channel_id: result.donation.channel_id,
        event_id: result.donation.event_id,
      },
    });
  } catch (err) {
    sendError(res, err, '[simulate-donation]');
  }
});

// Donor management. Every column except the session credential (`magic_token`,
// `token_expires_at`): handing it out would let `admin:donors` act as any admin.
const DONOR_SUMMARY_SELECT = {
  id: true,
  email: true,
  total_donated: true,
  balance_remaining: true,
  balance_held_cents: true,
  role: true,
  email_verified: true,
  is_frozen: true,
  created_at: true,
  updated_at: true,
} as const;

router.get('/donors', requireScope('admin:donors'), async (req, res) => {
  const { q, offset } = req.query;
  const where = typeof q === 'string' ? { email: { contains: q } } : {};
  const [donors, total] = await Promise.all([
    prisma.donor.findMany({
      where,
      select: DONOR_SUMMARY_SELECT,
      orderBy: { created_at: 'desc' },
      take: 50,
      skip: Number(offset) || 0,
    }),
    prisma.donor.count({ where }),
  ]);
  res.json({ donors, total });
});

router.post('/donors', requireScope('admin:donors'), async (req, res) => {
  const { email, role } = req.body;
  if (!email || !String(email).trim()) {
    return res.status(400).json({ error: 'email is required' });
  }
  if (role && !['USER', 'MODERATOR', 'ADMIN'].includes(role)) {
    return res.status(400).json({ error: 'role must be USER, MODERATOR, or ADMIN' });
  }
  // Granting a staff role is operator-only, as on PATCH /donors/:id/role.
  if (role && role !== 'USER' && req.credential?.kind === 'service-token') {
    return res.status(403).json({ error: 'Operator access required' });
  }
  try {
    const donor = await prisma.donor.create({
      data: { email: String(email).trim().toLowerCase(), role: role || 'USER' },
      select: DONOR_SUMMARY_SELECT,
    });
    res.json(donor);
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') {
      return res.status(409).json({ error: 'Donor with this email already exists' });
    }
    throw e;
  }
});

router.get('/donors/:id', requireScope('admin:donors'), async (req, res) => {
  const donor = await prisma.donor.findUnique({
    where: { id: req.params.id },
    select: {
      id: true,
      email: true,
      total_donated: true,
      balance_remaining: true,
      balance_held_cents: true,
      role: true,
      is_frozen: true,
      created_at: true,
      updated_at: true,
      donations: { orderBy: { created_at: 'desc' }, take: 50 },
      reward_claims: {
        orderBy: { created_at: 'desc' },
        take: 50,
        include: { reward: true, variant: { select: { options: true } } },
      },
      poll_votes: { orderBy: { created_at: 'desc' }, take: 50 },
      fund_contributions: { orderBy: { created_at: 'desc' }, take: 50, include: { target: true } },
      balance_adjustments: { orderBy: { created_at: 'desc' }, take: 50 },
    },
  });
  if (!donor) return res.status(404).json({ error: 'Donor not found' });
  const pool_credits = await prisma.$transaction((tx) => readPoolCreditSummaryTx(tx, donor.id));
  const reward_claims = await prisma.$transaction((tx) =>
    Promise.all(
      donor.reward_claims.map(async (claim) => ({
        ...claim,
        source: 'donor',
        funding_donation_ids: (await readRewardFundingTx(tx, claim)).donation_ids,
      })),
    ),
  );
  res.json({ ...donor, reward_claims, pool_credits });
});

router.patch('/donors/:id/role', requireAdminOperator(), async (req, res) => {
  const { role } = req.body;
  if (!['USER', 'MODERATOR', 'ADMIN'].includes(role)) {
    return res.status(400).json({ error: 'role must be USER, MODERATOR, or ADMIN' });
  }
  const donor = await prisma.donor.update({
    where: { id: req.params.id },
    data: { role },
  });
  res.json({ success: true, email: donor.email, role: donor.role });
});

router.post('/donors/:id/revoke-token', requireScope('admin:donors'), async (req, res) => {
  const donor = await prisma.donor.update({
    where: { id: req.params.id },
    data: { magic_token: null, token_expires_at: null, sessions: { deleteMany: {} } },
  });
  res.json({ success: true, email: donor.email });
});

router.post('/donors/:id/regenerate-token', requireAdminOperator(), async (req, res) => {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenExpiresAt = new Date(Date.now() + TOKEN_TTL_MS);
  const donor = await prisma.donor.update({
    where: { id: req.params.id },
    data: { magic_token: token, token_expires_at: tokenExpiresAt, sessions: { deleteMany: {} } },
  });
  res.json({ success: true, email: donor.email, magic_token: donor.magic_token });
});

router.post('/donors/:id/freeze', requireScope('admin:donors'), async (req, res) => {
  const { frozen } = req.body;
  if (typeof frozen !== 'boolean') return res.status(400).json({ error: 'frozen must be boolean' });
  const donor = await prisma.donor.update({
    where: { id: req.params.id },
    // An unfrozen donor signs in again; old sessions do not come back.
    data: { is_frozen: frozen, ...(frozen ? { sessions: { deleteMany: {} } } : {}) },
  });
  res.json({ success: true, email: donor.email, is_frozen: donor.is_frozen });
});

router.post('/donors/:id/adjust-balance', requireScope('admin:donors'), async (req, res) => {
  const { amount_cents, reason, type } = req.body;
  const cents = Number(amount_cents);
  if (!Number.isInteger(cents) || cents === 0) {
    return res.status(400).json({ error: 'amount_cents must be a non-zero integer' });
  }
  if (!ADMIN_ADJUSTMENT_TYPES.includes(type)) {
    return res.status(400).json({ error: 'Invalid adjustment type' });
  }
  try {
    const result = await prisma.$transaction((tx) =>
      adjustWalletCreditTx(tx, req.params.id, cents, type, reason, 'admin'),
    );
    const donor = await prisma.donor.findUnique({
      where: { id: req.params.id },
      select: { email: true },
    });
    res.json({ ...result, email: donor?.email });
  } catch (e) {
    sendError(res, e, '[admin/adjust-balance]');
  }
});

/**
 * POST /admin/donors/sweep-credits
 * Bulk credit sweep-out (#60): zeros balance_remaining for every donor
 * matching an optional balance-range filter. Two-step confirmation:
 *   - confirm omitted/false → dry-run PREVIEW only (donor_count, total_cents,
 *     and a small sample) — nothing is written.
 *   - confirm: true → actually performs the sweep.
 * This mirrors the client's own "are you sure?" dialog with a
 * server-enforced confirmation, so a bulk zero-out can never happen from a
 * single accidental request.
 *
 * Each swept donor gets a FREEZE_ZERO BalanceAdjustment. Donor has no name
 * field (see #57) — reason references the donor's most recent donation's
 * self-reported donor_name (or "Anonymous") so the audit trail is
 * human-readable instead of just a bare donor id.
 */
router.post('/donors/sweep-credits', requireScope('admin:donors'), async (req, res) => {
  const { min_balance_cents, max_balance_cents, confirm } = req.body;

  const where: {
    balance_remaining: { gt: number; gte?: number; lte?: number };
  } = { balance_remaining: { gt: 0 } };
  if (min_balance_cents != null) {
    const min = Number(min_balance_cents);
    if (!Number.isInteger(min) || min < 0) {
      return res.status(400).json({ error: 'min_balance_cents must be a non-negative integer' });
    }
    where.balance_remaining.gte = min;
  }
  if (max_balance_cents != null) {
    const max = Number(max_balance_cents);
    if (!Number.isInteger(max) || max < 0) {
      return res.status(400).json({ error: 'max_balance_cents must be a non-negative integer' });
    }
    where.balance_remaining.lte = max;
  }

  try {
    const result = await prisma.$transaction((tx) =>
      sweepWalletCreditsTx(tx, where, confirm === true, 'admin'),
    );
    res.json(result);
  } catch (e) {
    sendError(res, e, '[admin/sweep-credits]');
  }
});

router.get(
  '/donors/:id/reverse-spend-preview',
  requireScope('admin:donors'),
  handle('[admin/reversal-preview]', async (req, res) => {
    if (typeof req.query.spend_type !== 'string' || typeof req.query.spend_id !== 'string')
      return res.status(400).json({ error: 'spend_type and spend_id required' });
    res.json(
      await prisma.$transaction((tx) =>
        previewSpendReversalTx(
          tx,
          req.params.id!,
          req.query.spend_type as string,
          req.query.spend_id as string,
        ),
      ),
    );
  }),
);
router.get(
  '/targets/:id/reversal-preview',
  requireScope('admin:targets'),
  handle('[admin/reversal-preview]', async (req, res) => {
    res.json(
      await prisma.$transaction((tx) => previewIncentiveReversalTx(tx, 'target', req.params.id!)),
    );
  }),
);
router.get(
  '/polls/options/:id/reversal-preview',
  requireScope('admin:polls'),
  handle('[admin/reversal-preview]', async (req, res) => {
    res.json(
      await prisma.$transaction((tx) => previewIncentiveReversalTx(tx, 'option', req.params.id!)),
    );
  }),
);
router.post('/donors/:id/reverse-spend', requireScope('admin:donors'), async (req, res) => {
  const { spend_type, spend_id } = req.body;
  if (!spend_type || !spend_id) {
    return res.status(400).json({ error: 'spend_type and spend_id required' });
  }
  try {
    await withWebhooks((tx, _emit, publisher) =>
      reverseSpendTx(tx, req.params.id, spend_type, spend_id, 'admin', publisher),
    );
    res.json({ success: true });
  } catch (e) {
    sendError(res, e, '[admin/reverse-spend]');
  }
});

// Polls CRUD
router.get('/polls', requireScope('admin:polls'), async (req, res) => {
  res.json(
    await prisma.$transaction(async (tx) =>
      Promise.all(
        (
          await tx.poll.findMany({ include: { options: true }, orderBy: { created_at: 'desc' } })
        ).map(async (row) => ({ ...row, ...(await incentiveAllocationTx(tx, 'poll', row.id)) })),
      ),
    ),
  );
});

router.patch('/polls/options/:id', requireScope('admin:polls'), async (req, res) => {
  const { label, image_url } = req.body;
  // `image_url` present sets/clears the option image (replace or remove deletes
  // the previous upload); omitting it keeps the current image.
  const option = await updatePollOption(
    req.params.id,
    label,
    'image_url' in req.body ? image_url || null : undefined,
  );
  res.json(option);
});

router.delete('/polls/options/:id', requireScope('admin:polls'), async (req, res) => {
  try {
    const result = await reverseAndDeactivate('POLL_OPTION', req.params.id, 'admin');
    res.json({ success: true, ...result });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: (err as Error).message });
  }
});

router.post('/polls/options/:id/refund', requireScope('admin:polls'), async (req, res) => {
  try {
    const result = await withWebhooks((tx, _emit, publisher) =>
      refundPollOptionVotes(tx, req.params.id, 'admin', publisher),
    );
    res.json({ success: true, ...result });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: (err as Error).message });
  }
});

// Pledges
router.post('/pledges/:id/check-stripe', requireScope('admin:pledges'), async (req, res) => {
  try {
    const pledge = await prisma.pendingPledge.findUnique({ where: { id: req.params.id } });
    if (!pledge) return res.status(404).json({ error: 'Pledge not found' });
    res.json(await reconcilePledge(pledge.pledge_token));
  } catch (error) {
    sendError(res, error, '[admin/check-stripe]');
  }
});
router.get(
  '/pledges',
  requireScope('admin:pledges'),
  handle('[admin/pledges]', async (req, res) => {
    const statuses = typeof req.query.status === 'string' ? req.query.status.split(',') : [];
    if (
      (req.query.status !== undefined && typeof req.query.status !== 'string') ||
      statuses.some(
        (s) => !['OPEN', 'FULFILLED', 'EXPIRED', 'CANCELLED', 'PAYMENT_REVIEW'].includes(s),
      )
    )
      return res.status(400).json({ error: 'Invalid pledge status filter' });
    const paymentState = req.query.payment_state;
    if (
      paymentState !== undefined &&
      (typeof paymentState !== 'string' ||
        ![
          'READY',
          'OPEN',
          'PROCESSING',
          'UNKNOWN',
          'NON_PAYMENT',
          'FULFILLED',
          'LEGACY_PAID',
          'PAYMENT_REVIEW',
        ].includes(paymentState))
    )
      return res.status(400).json({ error: 'Invalid pledge payment-state filter' });
    const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
    const limit = req.query.limit === undefined ? 100 : Number(req.query.limit);
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 200 ||
      (req.query.overdue !== undefined && !['true', 'false'].includes(String(req.query.overdue)))
    )
      return res.status(400).json({ error: 'Invalid pledge pagination/filter' });
    const now = new Date();
    const overdue: Prisma.PendingPledgeWhereInput = {
      status: 'OPEN',
      expires_at: { lt: now },
      OR: [{ checkout_session_status: null }, { checkout_session_status: { not: 'complete' } }],
    };
    const where: Prisma.PendingPledgeWhereInput = {
      AND: [
        ...(statuses.length ? [{ status: { in: statuses } }] : []),
        ...(paymentState === 'LEGACY_PAID' ? [{ format: 'LEGACY' }] : []),
        ...(req.query.overdue === 'true'
          ? [overdue]
          : req.query.overdue === 'false'
            ? [{ NOT: overdue }]
            : []),
      ],
    };
    const [storedTotal, candidates] = await prisma.$transaction(async (tx) =>
      Promise.all([
        tx.pendingPledge.count({ where }),
        tx.pendingPledge.findMany({
          where,
          include: {
            items: true,
            fulfilled_by: { include: { donor: { select: { email: true } } } },
          },
          orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
          take: paymentState === undefined ? limit : undefined,
          skip: paymentState === undefined ? offset : undefined,
        }),
      ]),
    );
    // Canonical payment outcomes can differ from stored status (late LEGACY cash
    // keeps EXPIRED). Filter the shared projection BEFORE paginating/counting it.
    const matching =
      paymentState === undefined
        ? candidates
        : candidates.filter((pledge) => pledgePaymentState(pledge) === paymentState);
    const total = paymentState === undefined ? storedTotal : matching.length;
    const pledges = paymentState === undefined ? matching : matching.slice(offset, offset + limit);
    res.set('X-Total-Count', String(total));
    res.json(
      await Promise.all(
        pledges.map(async (pledge) => ({
          ...pledge,
          payment_state: pledgePaymentState(pledge),
          overdue:
            pledge.status === 'OPEN' &&
            pledge.expires_at < now &&
            pledge.checkout_session_status !== 'complete',
          admin_review_required: pledge.status === 'PAYMENT_REVIEW',
          wallet_held_cents: pledge.wallet_hold_status === 'HELD' ? pledge.held_wallet_cents : 0,
          shipping_cents: pledge.fulfilled_by?.shipping_cents ?? null,
          items: await Promise.all(
            pledge.items.map(async (item) => {
              const reward =
                item.kind === 'REWARD'
                  ? await prisma.reward.findUnique({
                      where: { id: item.target_id },
                      select: { cost_cents: true, title: true },
                    })
                  : null;
              return {
                ...item,
                current_price_cents: reward?.cost_cents ?? null,
                label: reward?.title ?? item.target_id,
              };
            }),
          ),
        })),
      ),
    );
  }),
);
router.get('/blocked-words', requireScope('admin:blocked-words'), async (req, res) => {
  const words = await prisma.blockedWord.findMany({ orderBy: { word: 'asc' } });
  res.json(words);
});

router.post('/blocked-words', requireScope('admin:blocked-words'), async (req, res) => {
  const { word } = req.body;
  if (!word || !word.trim()) return res.status(400).json({ error: 'word required' });
  try {
    const blocked = await prisma.blockedWord.create({ data: { word: word.trim().toLowerCase() } });
    res.json(blocked);
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002')
      return res.status(409).json({ error: 'Word already exists' });
    throw e;
  }
});

router.delete('/blocked-words/:id', requireScope('admin:blocked-words'), async (req, res) => {
  await prisma.blockedWord.delete({ where: { id: req.params.id } });
  res.json({ success: true });
});

// Targets CRUD
router.delete('/targets/:id', requireScope('admin:targets'), async (req, res) => {
  try {
    const result = await reverseAndDeactivate('TARGET', req.params.id, 'admin');

    res.json({ success: true, ...result });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: (err as Error).message });
  }
});

router.post('/targets/:id/refund', requireScope('admin:targets'), async (req, res) => {
  try {
    const result = await withWebhooks((tx, _emit, publisher) =>
      refundTargetContributions(tx, req.params.id, 'admin', publisher),
    );
    res.json({ success: true, ...result });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: (err as Error).message });
  }
});

// Milestones (#499): create, list and delete stay admin-only, unlike the incentives
// in routes/incentiveRoutes.ts. The update (edit or deactivate) is also mounted for
// moderators at /api/moderator/milestones/:id (#536), same body semantics, and both
// tiers get the strict partial PATCH (#549).
router.get(
  '/milestones',
  requireScope('admin:milestones'),
  handle('[admin/milestones]', async (_req, res) => {
    res.json(await listMilestones());
  }),
);
router.post(
  '/milestones',
  requireScope('admin:milestones'),
  handle('[admin/milestones]', async (req, res) => {
    res.json(await createMilestone(req.body ?? {}));
  }),
);
router.put(
  '/milestones/:id',
  requireScope('admin:milestones'),
  handle('[admin/milestones]', async (req, res) => {
    res.json(await updateMilestone(req.params.id!, req.body ?? {}));
  }),
);
// PATCH (#549): only the fields in the body change (see lib/patchBody.ts).
router.patch(
  '/milestones/:id',
  requireScope('admin:milestones'),
  handle('[admin/milestones]', async (req, res) => {
    res.json(await patchMilestone(req.params.id!, req.body));
  }),
);
router.delete(
  '/milestones/:id',
  requireScope('admin:milestones'),
  handle('[admin/milestones]', async (req, res) => {
    await deleteMilestone(req.params.id!);
    res.json({ success: true });
  }),
);

// Auctions CRUD
router.delete('/auctions/:id', requireScope('admin:auctions'), async (req, res) => {
  try {
    const bidCount = await prisma.bid.count({ where: { auction_id: req.params.id } });
    if (bidCount > 0) {
      return res.status(409).json({
        error: 'Cannot delete an auction with existing bids; cancel or deactivate it instead',
      });
    }
    const existing = await prisma.auction.findUnique({
      where: { id: req.params.id },
      select: { image_url: true },
    });
    await prisma.auction.delete({ where: { id: req.params.id } });
    await deleteUploadByUrl(existing?.image_url);
    res.json({ success: true });
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'P2025') return res.status(404).json({ error: 'Auction not found' });
    if (code === 'P2003') {
      return res.status(409).json({
        error: 'Cannot delete an auction with existing bids; cancel or deactivate it instead',
      });
    }
    throw err;
  }
});

router.get('/auctions/:id/offers', requireScope('admin:auctions'), async (req, res) => {
  const offers = await prisma.auctionOffer.findMany({
    where: { auction_id: req.params.id },
    include: { donor: { select: { email: true, id: true } } },
    orderBy: { rank: 'asc' },
  });
  res.json(offers);
});

router.get('/auctions/:id/bids', requireScope('admin:auctions'), async (req, res) => {
  const bids = await prisma.bid.findMany({
    where: { auction_id: req.params.id },
    include: { donor: { select: { email: true, id: true } } },
    orderBy: { created_at: 'desc' },
  });
  res.json(bids);
});

router.get('/auction-wins', requireScope('admin:auction-wins'), async (req, res) => {
  res.json(
    await prisma.auctionWin.findMany({
      include: { auction: true, donor: { select: { email: true } } },
      orderBy: { created_at: 'desc' },
    }),
  );
});

// Webhook endpoints
router.get('/destinations', requireScope('admin:destinations'), async (req, res) => {
  const endpoints = await prisma.webhookDestination.findMany({
    orderBy: { created_at: 'desc' },
  });
  // #127: never return secret/amqp_url credentials in clear.
  res.json(endpoints.map(toDestinationResponse));
});

/**
 * PRD-0002 §T1: the Tiltify format is RabbitMQ-only (no consumer reads a bare
 * Tiltify body over HTTP). Returns an error message, or null when valid.
 */
function payloadFormatError(destType: string, format: unknown): string | null {
  if (!(PAYLOAD_FORMATS as readonly unknown[]).includes(format)) {
    return 'payload_format must be NATIVE or TILTIFY';
  }
  if (format === 'TILTIFY' && destType !== 'RABBITMQ') {
    return 'payload_format TILTIFY requires destination_type RABBITMQ';
  }
  return null;
}

router.post('/destinations', requireScope('admin:destinations'), async (req, res) => {
  const {
    url,
    secret,
    event_types,
    verify_ssl,
    description,
    destination_type,
    amqp_url,
    amqp_exchange,
    amqp_routing_key,
    payload_format,
  } = req.body;

  const destType = destination_type ?? 'HTTP';
  const format = payload_format ?? 'NATIVE';
  const formatError = payloadFormatError(destType, format);
  if (formatError) return res.status(400).json({ error: formatError });

  if (destType === 'HTTP') {
    if (!url || typeof url !== 'string') {
      return res.status(400).json({ error: 'url is required for HTTP endpoints' });
    }
    try {
      new URL(url);
    } catch {
      return res.status(400).json({ error: 'url must be a valid URL' });
    }
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      return res.status(400).json({ error: 'url must use http or https' });
    }
  } else if (destType === 'RABBITMQ') {
    if (!amqp_url || typeof amqp_url !== 'string') {
      return res.status(400).json({ error: 'amqp_url is required for RabbitMQ endpoints' });
    }
    if (!amqp_url.startsWith('amqp://') && !amqp_url.startsWith('amqps://')) {
      return res.status(400).json({ error: 'amqp_url must start with amqp:// or amqps://' });
    }
    // A TILTIFY Destination computes the routing key per message (§T3).
    if (format === 'NATIVE' && (!amqp_routing_key || typeof amqp_routing_key !== 'string')) {
      return res.status(400).json({ error: 'amqp_routing_key is required for RabbitMQ endpoints' });
    }
  } else {
    return res.status(400).json({ error: 'destination_type must be HTTP or RABBITMQ' });
  }

  if (event_types && !Array.isArray(event_types)) {
    return res.status(400).json({ error: 'event_types must be an array' });
  }
  if (event_types && !event_types.every(isWebhookMessageType)) {
    return res.status(400).json({ error: 'event_types contains invalid event type' });
  }

  const generatedSecret = secret || crypto.randomBytes(32).toString('hex');
  const destination = await prisma.webhookDestination.create({
    data: {
      url: url ?? '',
      secret: generatedSecret,
      event_types: JSON.stringify(event_types ?? []),
      verify_ssl: verify_ssl ?? true,
      description: description ?? null,
      destination_type: destType,
      amqp_url: amqp_url ?? null,
      amqp_exchange: amqp_exchange ?? (format === 'TILTIFY' ? TILTIFY_DEFAULT_EXCHANGE : ''),
      amqp_routing_key: amqp_routing_key ?? null,
      payload_format: format,
    },
  });
  // #127: the secret is disclosed once, on creation only.
  res.status(201).json({
    ...toDestinationResponse(destination),
    secret: destination.secret,
  });
});

router.put('/destinations/:id', requireScope('admin:destinations'), async (req, res) => {
  const {
    url,
    event_types,
    verify_ssl,
    is_active,
    description,
    destination_type,
    amqp_url,
    amqp_exchange,
    amqp_routing_key,
    payload_format,
  } = req.body;

  const current = await prisma.webhookDestination.findUnique({
    where: { id: req.params.id },
    select: {
      destination_type: true,
      payload_format: true,
      amqp_routing_key: true,
      amqp_url: true,
    },
  });
  if (!current) return res.status(404).json({ error: 'Destination not found' });
  // Validate the Destination as it will be after the update, not the request alone.
  const destType = destination_type ?? current.destination_type;
  const format = payload_format ?? current.payload_format;
  const formatError = payloadFormatError(destType, format);
  if (formatError) return res.status(400).json({ error: formatError });
  const routingKey = amqp_routing_key !== undefined ? amqp_routing_key : current.amqp_routing_key;
  if (destType === 'RABBITMQ' && format === 'NATIVE' && !routingKey) {
    // Without one, every NATIVE message would stall the queue as an endpoint failure.
    return res.status(400).json({ error: 'amqp_routing_key is required for RabbitMQ endpoints' });
  }

  if (destType === 'HTTP') {
    if (url !== undefined) {
      try {
        new URL(url);
      } catch {
        return res.status(400).json({ error: 'url must be a valid URL' });
      }
      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        return res.status(400).json({ error: 'url must use http or https' });
      }
    }
  } else if (destType === 'RABBITMQ') {
    if (amqp_url !== undefined) {
      if (
        typeof amqp_url !== 'string' ||
        (!amqp_url.startsWith('amqp://') && !amqp_url.startsWith('amqps://'))
      ) {
        return res.status(400).json({ error: 'amqp_url must start with amqp:// or amqps://' });
      }
    }
    if (amqp_routing_key !== undefined && typeof amqp_routing_key !== 'string') {
      return res.status(400).json({ error: 'amqp_routing_key must be a string' });
    }
  } else {
    return res.status(400).json({ error: 'destination_type must be HTTP or RABBITMQ' });
  }

  if (event_types !== undefined) {
    if (!Array.isArray(event_types)) {
      return res.status(400).json({ error: 'event_types must be an array' });
    }
    if (!event_types.every(isWebhookMessageType)) {
      return res.status(400).json({ error: 'event_types contains invalid event type' });
    }
  }

  // #127: a masked edit (password `****`) keeps the stored password.
  let updatedAmqpUrl: string | undefined;
  if (amqp_url !== undefined) {
    try {
      updatedAmqpUrl = resolveAmqpUrlUpdate(amqp_url, current.amqp_url);
    } catch {
      return res.status(400).json({ error: 'amqp_url must be a valid URL' });
    }
  }

  const endpoint = await prisma.webhookDestination.update({
    where: { id: req.params.id },
    data: {
      ...(url !== undefined ? { url } : {}),
      ...(event_types !== undefined ? { event_types: JSON.stringify(event_types) } : {}),
      ...(verify_ssl !== undefined ? { verify_ssl } : {}),
      ...(is_active !== undefined ? { is_active } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(destination_type !== undefined ? { destination_type: destType } : {}),
      ...(updatedAmqpUrl !== undefined ? { amqp_url: updatedAmqpUrl } : {}),
      ...(amqp_exchange !== undefined ? { amqp_exchange } : {}),
      ...(amqp_routing_key !== undefined ? { amqp_routing_key } : {}),
      ...(payload_format !== undefined ? { payload_format } : {}),
    },
  });
  // Reactivated (or reconfigured): its waiting messages resume now, not on the next tick.
  if (endpoint.is_active) wakeDispatcher(endpoint.id);
  res.json(toDestinationResponse(endpoint));
});

router.post(
  '/destinations/:id/rotate-secret',
  requireScope('admin:destinations'),
  async (req, res) => {
    const newSecret = crypto.randomBytes(32).toString('hex');
    const destination = await prisma.webhookDestination.update({
      where: { id: req.params.id },
      data: { secret: newSecret },
    });
    // #127: the rotated secret is disclosed once, here only.
    res.json({
      ...toDestinationResponse(destination),
      secret: destination.secret,
    });
  },
);

router.delete('/destinations/:id', requireScope('admin:destinations'), async (req, res) => {
  try {
    await prisma.webhookDestination.delete({ where: { id: req.params.id } });
  } catch (err) {
    if ((err as { code?: string }).code === 'P2025') {
      return res.status(404).json({ error: 'Webhook endpoint not found' });
    }
    throw err;
  }
  res.json({ success: true });
});

/** Wire shape of a delivery row: the Prisma field `message_type` is sent as `event_type` (ADR-0006). */
function toDeliveryResponse<T extends { message_type: string }>({ message_type, ...rest }: T) {
  return { ...rest, event_type: message_type };
}

/** Fields reset when a FAILED delivery is requeued; `seq` and `message_id` are kept. */
function requeueData() {
  return {
    status: 'PENDING',
    attempts: 0,
    next_attempt_at: new Date(),
    last_error: null,
    last_status_code: null,
  };
}

router.get('/destinations/:id/deliveries', requireScope('admin:destinations'), async (req, res) => {
  const { limit = 50, offset = 0 } = req.query;
  const [deliveries, total] = await Promise.all([
    prisma.webhookDelivery.findMany({
      where: { destination_id: req.params.id },
      orderBy: { seq: 'desc' },
      take: Number(limit),
      skip: Number(offset),
    }),
    prisma.webhookDelivery.count({ where: { destination_id: req.params.id } }),
  ]);
  res.json({
    deliveries: deliveries.map(toDeliveryResponse),
    total,
  });
});

router.post('/destinations/:id/test', requireScope('admin:destinations'), async (req, res) => {
  const endpoint = await prisma.webhookDestination.findUnique({ where: { id: req.params.id } });
  if (!endpoint) return res.status(404).json({ error: 'Webhook endpoint not found' });

  const payload = {
    id: crypto.randomUUID(),
    type: 'ping',
    created_at: new Date().toISOString(),
    data: { message: 'test ping from donation platform' },
  };

  const seq = await prisma.$transaction(async (tx) => {
    const row = await tx.webhookDestinationSeq.upsert({
      where: { destination_id: req.params.id },
      create: { destination_id: req.params.id, seq: 1 },
      update: { seq: { increment: 1 } },
    });
    await tx.webhookDelivery.create({
      data: {
        destination_id: req.params.id,
        seq: row.seq,
        message_id: payload.id,
        message_type: 'ping',
        payload: JSON.stringify(payload),
        status: 'PENDING',
        next_attempt_at: new Date(),
      },
    });
    return row.seq;
  });
  wakeDispatcher(req.params.id);

  res.json({ success: true, seq });
});

router.post(
  '/destinations/:id/deliveries/:deliveryId/requeue',
  requireScope('admin:destinations'),
  async (req, res) => {
    const delivery = await prisma.webhookDelivery.findFirst({
      where: { id: req.params.deliveryId, destination_id: req.params.id },
    });
    if (!delivery) return res.status(404).json({ error: 'Delivery not found' });
    if (delivery.status !== 'FAILED') {
      return res.status(409).json({ error: 'Only FAILED deliveries can be requeued' });
    }
    if (delivery.payload === '') {
      return res.status(409).json({ error: 'This delivery was never built and cannot be resent' });
    }

    const updated = await prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: requeueData(),
    });
    wakeDispatcher(req.params.id);

    res.json(toDeliveryResponse(updated));
  },
);

router.post(
  '/destinations/:id/requeue-failed',
  requireScope('admin:destinations'),
  async (req, res) => {
    const destination = await prisma.webhookDestination.findUnique({
      where: { id: req.params.id },
    });
    if (!destination) return res.status(404).json({ error: 'Destination not found' });

    const { count } = await prisma.webhookDelivery.updateMany({
      where: { destination_id: req.params.id, status: 'FAILED', payload: { not: '' } },
      data: requeueData(),
    });
    // Rows whose payload was never built cannot be resent; report them so the
    // operator knows some FAILED rows remain.
    const unbuilt = await prisma.webhookDelivery.count({
      where: { destination_id: req.params.id, status: 'FAILED', payload: '' },
    });
    wakeDispatcher(req.params.id);

    res.json({ requeued: count, skipped_unbuilt: unbuilt });
  },
);

// Feature flags: list and toggle only (#97 — trimmed to what the admin UI
// needs). Flags are created by migrations; the patch body is
// `{ enabled: boolean }`.
router.get('/feature-flags', requireScope('admin:feature-flags'), async (req, res) => {
  const flags = await prisma.featureFlag.findMany({
    orderBy: { name: 'asc' },
  });
  res.json(flags);
});

router.patch('/feature-flags/:name', requireScope('admin:feature-flags'), async (req, res) => {
  const { enabled } = req.body;
  if (typeof enabled !== 'boolean') {
    return res.status(400).json({ error: 'enabled must be a boolean' });
  }
  const existing = await prisma.featureFlag.findUnique({
    where: { name: req.params.name },
  });
  if (!existing) return res.status(404).json({ error: 'Feature flag not found' });
  const flag = await prisma.featureFlag.update({
    where: { name: req.params.name },
    data: { is_enabled: enabled },
  });
  invalidateFlagCache();
  res.json(flag);
});

// Broadcast banner management moved to the moderator tier (#99):
// GET/PUT/DELETE /api/moderator/banner. These admin routes are gone.

// ---------------------------------------------------------------------------
// Feedback queue (ported from the esa-crew-corner feedback bubble). Read and
// resolution are ADMIN-only: the reports carry the sender's page state (DOM
// snapshot, diagnostics), which must never leak through moderator routes.
// Sender emails appear here by the standing privacy rule — only admin.ts may
// return donor email.
// ---------------------------------------------------------------------------

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_MAGIC = [0xff, 0xd8, 0xff];

/** Content type from the stored bytes' magic numbers, never from the sender. */
function looksLikeScreenshot(bytes: Buffer): string | null {
  if (PNG_MAGIC.every((b, i) => bytes[i] === b)) return 'image/png';
  if (JPEG_MAGIC.every((b, i) => bytes[i] === b)) return 'image/jpeg';
  return null;
}

router.get(
  '/feedback',
  requireScope('admin:feedback'),
  handle('[admin/feedback]', async (req, res) => {
    const [items, open_count] = await Promise.all([
      loadFeedbackQueue(parseQueueFilter(req.query.filter)),
      countOpenFeedback(),
    ]);
    res.json({ open_count, items });
  }),
);

router.get(
  '/feedback/:id',
  requireScope('admin:feedback'),
  handle('[admin/feedback]', async (req, res) => {
    const item = await loadFeedbackItem(req.params.id!);
    if (!item) return res.status(404).json({ error: 'Feedback not found' });
    res.json(item);
  }),
);

// Opening a fresh report marks it SEEN; a no-op beyond that state.
router.post(
  '/feedback/:id/seen',
  requireScope('admin:feedback'),
  handle('[admin/feedback]', async (req, res) => {
    await markFeedbackSeen(req.params.id!);
    res.json({ success: true });
  }),
);

// The one write path: parseFeedbackUpdate + applyFeedbackUpdate, the exact
// pair the CLI uses, so validation and the resolver stamp are identical.
router.patch(
  '/feedback/:id',
  requireScope('admin:feedback'),
  handle('[admin/feedback]', async (req, res) => {
    const parsed = parseFeedbackUpdate({ ...req.body, id: req.params.id });
    if ('error' in parsed) {
      return res.status(400).json({ error: FEEDBACK_UPDATE_ERRORS[parsed.error] });
    }
    const resolverId = req.donor?.email || 'admin';
    const row = await applyFeedbackUpdate(parsed, resolverId);
    res.json({ success: true, status: row.status });
  }),
);

// Report files. Served only to admins; Content-Disposition inline so the DOM
// snapshot opens as a page that never runs (sandbox CSP) and cannot navigate
// away. A missing file is a 404, not a 500.
router.get(
  '/feedback/:id/screenshot',
  requireScope('admin:feedback'),
  handle('[admin/feedback]', async (req, res) => {
    const row = await prisma.feedback.findUnique({
      where: { id: req.params.id! },
      select: { screenshot_path: true },
    });
    if (!row?.screenshot_path) return res.status(404).json({ error: 'No screenshot' });
    const bytes = await readFeedbackFile(row.screenshot_path);
    if (!bytes) return res.status(404).json({ error: 'Screenshot file is gone' });
    const mime = looksLikeScreenshot(bytes) ?? 'application/octet-stream';
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(bytes);
  }),
);

router.get(
  '/feedback/:id/snapshot',
  requireScope('admin:feedback'),
  handle('[admin/feedback]', async (req, res) => {
    const row = await prisma.feedback.findUnique({
      where: { id: req.params.id! },
      select: { snapshot_path: true },
    });
    if (!row?.snapshot_path) return res.status(404).json({ error: 'No snapshot' });
    const bytes = await readFeedbackFile(row.snapshot_path);
    if (!bytes) return res.status(404).json({ error: 'Snapshot file is gone' });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    // Renders, never runs: `sandbox` blocks scripts and gives the document an
    // opaque origin, so it cannot read cookies or navigate away.
    res.setHeader('Content-Security-Policy', 'sandbox');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(bytes);
  }),
);

/**
 * Service tokens (#561, ADR-0016): create, list, revoke and rotate machine
 * credentials. These routes take no Scope — `admin:tokens` does not exist — so
 * no token can mint, edit or revoke a token (ADR-0016 Decision 4). An ADMIN
 * donor session or the operational admin key reaches them (`requireAdminOperator`).
 * The secret is disclosed once, at create and at rotate (#127 precedent), and is
 * never part of a list response.
 */
router.get('/tokens', requireAdminOperator(), async (_req, res) => {
  res.json(await listServiceTokens());
});

router.post('/tokens', requireAdminOperator(), async (req, res) => {
  const { name, scopes, expires_at } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'name is required' });
  }
  const trimmedName = name.trim();
  if (
    !Array.isArray(scopes) ||
    scopes.length === 0 ||
    !scopes.every((scope: unknown) => isServiceTokenScope(scope))
  ) {
    return res.status(400).json({ error: 'scopes must be a non-empty array of scopes' });
  }
  const uniqueScopes = [...new Set(scopes as ServiceTokenScope[])];
  if (uniqueScopes.length !== scopes.length) {
    return res.status(400).json({ error: 'scopes must not contain duplicates' });
  }
  let expiresAt: Date | null = null;
  if (expires_at !== undefined && expires_at !== null) {
    expiresAt = new Date(String(expires_at));
    if (Number.isNaN(expiresAt.getTime())) {
      return res.status(400).json({ error: 'expires_at must be an ISO 8601 timestamp' });
    }
    if (expiresAt.getTime() <= Date.now()) {
      return res.status(400).json({ error: 'expires_at must be in the future' });
    }
  }
  const existing = await getServiceTokenByName(trimmedName);
  if (existing) return res.status(409).json({ error: 'name already in use' });
  const token = await createServiceToken({
    name: trimmedName,
    scopes: uniqueScopes,
    expiresAt,
    // Plain audit label (Feedback.resolved_by precedent).
    createdBy: req.donor?.email ?? 'admin',
  });
  // The secret is disclosed once, on creation only.
  res.status(201).json(token);
});

router.post('/tokens/:id/revoke', requireAdminOperator(), async (req, res) => {
  const revoked = await revokeServiceToken(req.params.id, req.donor?.email ?? 'admin');
  if (!revoked) return res.status(404).json({ error: 'Not found' });
  res.json(revoked);
});

router.post('/tokens/:id/rotate', requireAdminOperator(), async (req, res) => {
  const result = await rotateServiceToken(req.params.id);
  if (!result.ok) {
    return result.reason === 'revoked'
      ? res.status(409).json({ error: 'Cannot rotate a revoked token' })
      : res.status(404).json({ error: 'Not found' });
  }
  // The new secret is disclosed once, here only (#127 precedent).
  res.json(result.token);
});

export default router;
