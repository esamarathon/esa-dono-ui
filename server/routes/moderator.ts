import { Router, type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { isBroadcastLevel } from '@dono/shared';
import prisma from '../lib/prisma.js';
import { readAccountingStatsTx } from '../services/accountingStats.js';
import {
  readStaffDonationsTx,
  readStaffClaimsTx,
  incentiveAllocationTx,
} from '../services/staffRead.js';
import { handle, httpError, sendError } from '../lib/httpError.js';
import { parseCredential } from '../lib/authHeader.js';
import { BannerInputError, clearBanner, getBanner, setBanner } from '../services/banner.js';
import {
  assignUnusedTx,
  listUnusedTx,
  unusedCategory,
  unusedTargetsTx,
  undoUnusedTx,
} from '../services/unusedPool.js';
import { moderateCustomEntryTx } from '../services/incentiveReversal.js';
import { updatePollOption, removeIncentive } from '../services/incentiveLifecycle.js';
import { patchMilestone, updateMilestone } from '../services/milestones.js';
import { withWebhooks } from '../services/webhooks/outbox.js';
import { mountIdentityRoutes } from './identityRoutes.js';
import { withoutCheckoutUrl } from '../services/auction.js';
import { mountIncentiveRoutes } from './incentiveRoutes.js';
import { moderatorAuth } from '../middleware/moderatorAuth.js';
import { requireScope } from '../middleware/requireScope.js';
import { upload, processAndStore, publicUrlFor } from '../lib/uploads.js';

// INVARIANT: no handler in this file may select/include `donor.email` (or
// return it via any other path) in a JSON response. Moderators can see
// donor_name, spend amounts, claim/entry content, and moderation metadata,
// but never the donor's email address — only ADMIN routes (server/routes/
// admin.ts, gated by the admin key or an ADMIN session) are allowed to expose it.
//
// This has regressed once already (fixed in 87ad5e4, then again for the
// donations endpoints): the pattern `donor: { select: { email: ... } } }` was
// removed from some handlers here but missed identical occurrences a few
// lines away in others, and shipped clean because no test asserted the
// negative case. `test/routes/moderator-donor-email.test.ts` statically
// greps this file for that pattern so a reintroduction fails CI immediately,
// regardless of which endpoint it's added to or whether that endpoint has
// its own behavioral test. Do not weaken or delete that test to make a
// change pass — if a moderator surface genuinely needs donor identity, use
// donor_name (already a plain column, no join needed) instead of email.
//
// The banner routes (#99, #354) return `Broadcast.updated_by`, which is an
// opaque operator label ("admin", "moderator", or "moderator:<id prefix>"),
// never an email. `bannerView` also redacts emails stored by earlier versions.
const router = Router();
router.use(moderatorAuth);

// The acting operator for banner attribution (#99): the key paths carry no
// identity, so they record the literal "admin"/"moderator".
function bannerActor(req: Request): string {
  const cred = parseCredential(req);
  if (cred?.kind === 'admin-key') return 'admin';
  if (cred?.kind === 'moderator-key') return 'moderator';
  return req.donor ? `moderator:${req.donor.id.slice(0, 8)}` : 'moderator';
}

// Response shape for a banner row: never an email, even a legacy stored one (#354).
function bannerView<T extends { updated_by: string | null }>(row: T): T {
  return row.updated_by?.includes('@') ? { ...row, updated_by: 'moderator' } : row;
}

// Site-wide banner (#61/#99): the singleton lives in services/banner.ts. The
// moderator read is the only surface that returns updated_by/updated_at.
router.get('/banner', requireScope('moderator:banner'), async (req, res) => {
  const broadcast = await getBanner();
  res.json(
    broadcast
      ? bannerView(broadcast)
      : {
          id: null,
          message: '',
          level: null,
          is_active: false,
          updated_by: null,
          updated_at: null,
        },
  );
});

router.put('/banner', requireScope('moderator:banner'), async (req, res) => {
  const { message, level } = req.body;
  if (typeof message !== 'string') {
    return res.status(400).json({ error: 'message must be a string' });
  }
  if (level != null && !isBroadcastLevel(level)) {
    return res.status(400).json({ error: 'level must be one of INFO, WARNING, CRITICAL, or null' });
  }
  try {
    res.json(bannerView(await setBanner({ message, level }, bannerActor(req))));
  } catch (e) {
    if (e instanceof BannerInputError) {
      return res.status(400).json({ error: e.message });
    }
    throw e;
  }
});

// Clear = soft clear: the row keeps its message for easy re-posting (#98).
router.delete('/banner', requireScope('moderator:banner'), async (req, res) => {
  await clearBanner(bannerActor(req));
  res.json({ success: true });
});

// Dashboard stats
router.get('/stats', requireScope('moderator:stats'), async (_req, res) => {
  const stats = await prisma.$transaction((tx) => readAccountingStatsTx(tx));
  res.json(stats.moderator);
});

// Channels and Events (routes/identityRoutes.ts)
mountIdentityRoutes(router, 'moderator');

// Rewards, polls, targets and auctions shared with admins (routes/incentiveRoutes.ts)
mountIncentiveRoutes(router, 'moderator');

// Milestones (#536): edit or deactivate with the admin route's body semantics
// (services/milestones.ts) — `is_active` in the body, undefined fields unchanged —
// so Kollekt's Activate/Deactivate control can toggle one at the source with the
// moderator key, or send the strict partial PATCH (#549) that cannot touch fields
// it does not send. Create, list and delete stay admin-only (routes/admin.ts).
router.put(
  '/milestones/:id',
  requireScope('moderator:milestones'),
  handle('[moderator/milestones]', async (req, res) => {
    res.json(await updateMilestone(req.params.id!, req.body ?? {}));
  }),
);
router.patch(
  '/milestones/:id',
  requireScope('moderator:milestones'),
  handle('[moderator/milestones]', async (req, res) => {
    res.json(await patchMilestone(req.params.id!, req.body));
  }),
);

router.get(
  '/unused-pool-money',
  requireScope('moderator:unused-pool-money'),
  handle('[moderator/unused]', async (req, res) => {
    res.json(
      await prisma.$transaction((tx) =>
        listUnusedTx(tx, {
          comments_only: req.query.comments_only !== 'false',
          show_ended: req.query.show_ended === 'true',
          channel_id: typeof req.query.channel_id === 'string' ? req.query.channel_id : undefined,
        }),
      ),
    );
  }),
);
router.get(
  '/donations/:id/unused-pool-money/targets',
  requireScope('moderator:donations'),
  handle('[moderator/unused]', async (req, res) => {
    const category = unusedCategory(req.query.category);
    res.json(await prisma.$transaction((tx) => unusedTargetsTx(tx, req.params.id!, category)));
  }),
);
router.post(
  '/donations/:id/unused-pool-money',
  requireScope('moderator:donations'),
  handle('[moderator/unused]', async (req, res) => {
    const category = unusedCategory(req.body?.category);
    if (typeof req.body?.target_id !== 'string') throw httpError(400, 'target_id required');
    res.json(
      await withWebhooks((tx, _emit, publisher) =>
        assignUnusedTx(
          tx,
          req.params.id!,
          category,
          req.body.target_id,
          req.body.expected_amount_cents,
          req.donor?.email || 'moderator',
          publisher,
        ),
      ),
    );
  }),
);
router.post(
  '/unused-pool-money/:category/:id/undo',
  requireScope('moderator:unused-pool-money'),
  handle('[moderator/unused]', async (req, res) => {
    const category = unusedCategory(req.params.category);
    res.json(
      await withWebhooks((tx, _emit, publisher) =>
        undoUnusedTx(tx, category, req.params.id!, req.donor?.email || 'moderator', publisher),
      ),
    );
  }),
);

// Polls CRUD
router.get('/polls', requireScope('moderator:polls'), async (req, res) => {
  res.json(
    await prisma.$transaction(async (tx) =>
      Promise.all(
        (
          await tx.poll.findMany({
            include: { options: true, custom_entries: true },
            orderBy: { created_at: 'desc' },
          })
        ).map(async (row) => ({ ...row, ...(await incentiveAllocationTx(tx, 'poll', row.id)) })),
      ),
    ),
  );
});

router.patch('/polls/options/:id', requireScope('moderator:polls'), async (req, res) => {
  const { label } = req.body;
  const option = await updatePollOption(req.params.id, label);
  res.json(option);
});

router.delete('/polls/options/:id', requireScope('moderator:polls'), async (req, res) => {
  try {
    await removeIncentive('POLL_OPTION', req.params.id);
    res.json({ success: true });
  } catch (err) {
    sendError(res, err, '[moderator/polls/options]');
  }
});

// Custom entries
router.get('/polls/:id/custom-entries', requireScope('moderator:polls'), async (req, res) => {
  const entries = await prisma.pollCustomEntry.findMany({
    where: { poll_id: req.params.id },
    include: {
      option: { include: { votes: { orderBy: { created_at: 'desc' }, take: 1 } } },
    },
    orderBy: { created_at: 'desc' },
  });
  res.json(entries);
});

router.patch('/polls/custom-entries/:id', requireScope('moderator:polls'), async (req, res) => {
  const { status } = req.body;
  if (!['APPROVED', 'REJECTED'].includes(status)) {
    return res.status(400).json({ error: 'Status must be APPROVED or REJECTED' });
  }

  try {
    const updated = await withWebhooks((tx, _emit, publisher) =>
      moderateCustomEntryTx(tx, req.params.id, status, req.donor?.email || 'moderator', publisher),
    );
    res.json(updated);
  } catch (e) {
    sendError(res, e, '[moderator/custom-entries]');
  }
});

// Rewards CRUD

// Image upload — returns { url } for storing in reward.image_url.
// Accepts jpeg/png/webp/gif up to 8 MB; resizes to ≤800 px wide and
// re-encodes to webp (~80 quality) before writing to disk.
router.post(
  '/uploads',
  requireScope('moderator:uploads'),
  upload.single('file'),
  async (req: Request, res: Response) => {
    if (!req.file) return res.status(400).json({ error: 'No file provided' });
    try {
      const filename = await processAndStore(req.file.buffer);
      res.json({ url: publicUrlFor(filename) });
    } catch (err) {
      console.error('[uploads] image processing failed:', err);
      res.status(500).json({ error: 'The image could not be processed' });
    }
  },
);

// Multer error handler (file-type rejection, size exceeded, etc.)
router.use('/uploads', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof multer.MulterError || err instanceof Error) {
    return res.status(400).json({ error: err.message });
  }
  _next(err);
});

// Claims
// Read-only from the moderator side: fulfillment status is not
// displayed/tracked here (admin retains its own status toggle at
// admin.ts's PATCH /claims/:id, which is unrelated and untouched).
router.get('/claims', requireScope('moderator:claims'), async (req, res) => {
  res.json(await prisma.$transaction((tx) => readStaffClaimsTx(tx, true)));
});

// Donations — read-only list + moderation flag. Downstream tools (exports,
// leaderboards, Discord role sync, etc.) key off `moderated` to know which
// donations a human has reviewed, so moderators need full read access here
// regardless of who the donor is. `donor_name` is a plain column on
// Donation — do not add `include: { donor: { select: { email: true } } }`
// (see file-level invariant above; caught by moderator-donor-email.test.ts).
router.get('/donations', requireScope('moderator:donations'), async (req, res) => {
  const donations = await prisma.donation.findMany({
    include: {
      channel: { select: { id: true, name: true, slug: true, event_id: true } },
      pledge: { include: { items: true } },
    },
    orderBy: { created_at: 'desc' },
  });

  // Batch-resolve each pledge item's target into a human-readable label
  // (#58) — e.g. "Best Runner: Runner A" or "T-shirt", never a raw
  // target_id/uuid — so a moderator can see at a glance what a donor
  // selected/pledged toward. target_id is polymorphic by kind (reward_id |
  // poll_option_id | target_id | poll_id for a POLL_CUSTOM write-in), so there's
  // no direct Prisma relation to include — resolve it via a few batched
  // lookups instead of one query per item.
  const allItems = donations.flatMap((d) => d.pledge?.items ?? []);
  const rewardIds = [
    ...new Set(allItems.filter((i) => i.kind === 'REWARD').map((i) => i.target_id)),
  ];
  const targetIds = [
    ...new Set(allItems.filter((i) => i.kind === 'TARGET').map((i) => i.target_id)),
  ];
  const optionIds = [
    ...new Set(allItems.filter((i) => i.kind === 'POLL_VOTE').map((i) => i.target_id)),
  ];
  const pollIds = [
    ...new Set(
      allItems
        .filter((i) => i.kind === 'POLL_VOTE' || i.kind === 'POLL_CUSTOM')
        .map((i) => i.poll_id)
        .filter((id): id is string => !!id),
    ),
  ];

  const [rewards, targets, options, polls] = await Promise.all([
    rewardIds.length
      ? prisma.reward.findMany({
          where: { id: { in: rewardIds } },
          select: { id: true, title: true },
        })
      : [],
    targetIds.length
      ? prisma.fundTarget.findMany({
          where: { id: { in: targetIds } },
          select: { id: true, title: true },
        })
      : [],
    optionIds.length
      ? prisma.pollOption.findMany({
          where: { id: { in: optionIds } },
          select: { id: true, label: true },
        })
      : [],
    pollIds.length
      ? prisma.poll.findMany({ where: { id: { in: pollIds } }, select: { id: true, title: true } })
      : [],
  ]);

  const rewardMap = new Map(rewards.map((r) => [r.id, r.title]));
  const targetMap = new Map(targets.map((g) => [g.id, g.title]));
  const optionMap = new Map(options.map((o) => [o.id, o.label]));
  const pollMap = new Map(polls.map((p) => [p.id, p.title]));

  const labelForItem = (item: {
    kind: string;
    target_id: string;
    poll_id: string | null;
    data: string | null;
    quantity: number;
  }) => {
    if (item.kind === 'REWARD') {
      const title = rewardMap.get(item.target_id) ?? 'Unknown reward';
      return item.quantity > 1 ? `${item.quantity}× ${title}` : title;
    }
    if (item.kind === 'TARGET') return targetMap.get(item.target_id) ?? 'Unknown target';
    if (item.kind === 'POLL_VOTE') {
      const pollTitle = item.poll_id ? pollMap.get(item.poll_id) : undefined;
      const optionLabel = optionMap.get(item.target_id) ?? 'Unknown option';
      return pollTitle ? `${pollTitle}: ${optionLabel}` : optionLabel;
    }
    if (item.kind === 'POLL_CUSTOM') {
      const pollTitle = item.poll_id ? pollMap.get(item.poll_id) : undefined;
      let writeInLabel = 'write-in';
      try {
        const parsed = item.data ? JSON.parse(item.data) : null;
        if (parsed?.label) writeInLabel = parsed.label;
      } catch {
        /* ignore */
      }
      return pollTitle ? `${pollTitle}: "${writeInLabel}"` : `"${writeInLabel}"`;
    }
    return 'Unknown item';
  };

  const staff = await prisma.$transaction((tx) =>
    readStaffDonationsTx(
      tx,
      donations.map((d) => d.id),
    ),
  );
  res.json(
    donations.map((d, index) => {
      const { pledge, ...rest } = d;
      const { pools: _privateCredits, ...current } = staff[index]!;
      void _privateCredits; // Deliberately omit the Pool-credit panel from moderator responses.
      return {
        ...rest,
        ...current,
        pledge_items: (pledge?.items ?? []).map((i) => ({
          kind: i.kind,
          label: labelForItem(i),
          amount_cents: i.amount_cents,
          quantity: i.quantity,
        })),
        top_up_cents: pledge?.top_up_cents ?? null,
      };
    }),
  );
});

/**
 * PATCH /moderator/donations/:id — `{ moderated?, hidden_from_overlay? }`, at least one.
 *
 * - `moderated` is the review toggle: native `donation.moderated` only. It does NOT
 *   republish on TILTIFY, because the body would not change and a republish of an
 *   anonymous donation removes it from the overlay (PRD-0002 §T8).
 * - `hidden_from_overlay` hides the donation from the stream overlay: native
 *   `donation.hidden` / `donation.unhidden`, and a TILTIFY republish (as `"Anonymous"`
 *   without `completed_at` when hidden, the full donation when shown; §T5–T6).
 *   Setting the value it already has publishes nothing.
 */
router.patch('/donations/:id', requireScope('moderator:donations'), async (req, res) => {
  const { moderated, hidden_from_overlay: hidden } = req.body;
  if (moderated === undefined && hidden === undefined) {
    return res
      .status(400)
      .json({ error: 'Provide moderated and/or hidden_from_overlay (booleans)' });
  }
  if (moderated !== undefined && typeof moderated !== 'boolean') {
    return res.status(400).json({ error: 'moderated must be a boolean' });
  }
  if (hidden !== undefined && typeof hidden !== 'boolean') {
    return res.status(400).json({ error: 'hidden_from_overlay must be a boolean' });
  }
  const moderatorEmail = req.donor?.email || 'moderator';

  const reviewFields = (value: boolean) =>
    value
      ? { moderated: true, moderated_at: new Date(), moderated_by: moderatorEmail }
      : { moderated: false, moderated_at: null, moderated_by: null };

  const donation = await withWebhooks(async (tx, _emit, publisher) => {
    // The snapshot is inside the transaction, so two concurrent hides publish once.
    return publisher.republish(req.params.id, async () => {
      if (!(await tx.donation.findUnique({ where: { id: req.params.id }, select: { id: true } })))
        return null;
      return tx.donation.update({
        where: { id: req.params.id },
        data: {
          ...(moderated === undefined ? {} : reviewFields(moderated)),
          ...(hidden === undefined ? {} : { hidden_from_overlay: hidden }),
        },
      });
    });
  });

  if (!donation) return res.status(404).json({ error: 'Donation not found' });
  res.json(donation);
});

// Targets CRUD
router.delete('/targets/:id', requireScope('moderator:targets'), async (req, res) => {
  try {
    await removeIncentive('TARGET', req.params.id);
    res.json({ success: true });
  } catch (err) {
    sendError(res, err, '[moderator/targets]');
  }
});

// Auction offer/bid views (the rest is shared): never expose
// donor.email (see file-level invariant above); donor_id is fine since it's
// an opaque identifier, not personal data. The Checkout URL is left out: the
// hosted payment page is prefilled with the donor's email.
router.get('/auctions/:id/offers', requireScope('moderator:auctions'), async (req, res) => {
  const offers = await prisma.auctionOffer.findMany({
    where: { auction_id: req.params.id },
    orderBy: { rank: 'asc' },
  });
  res.json(offers.map(withoutCheckoutUrl));
});

// All bids for an auction, newest first. Exposes only the opaque donor_id
// (never donor.email — see file-level invariant), same as the offers view.
router.get('/auctions/:id/bids', requireScope('moderator:auctions'), async (req, res) => {
  const bids = await prisma.bid.findMany({
    where: { auction_id: req.params.id },
    orderBy: { created_at: 'desc' },
  });
  res.json(bids);
});

export default router;
