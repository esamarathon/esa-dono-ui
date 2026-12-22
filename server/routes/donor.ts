import { Router, type Request, type Response } from 'express';
import { donorAuth } from '../middleware/donorAuth.js';
import prisma from '../lib/prisma.js';
import { handle } from '../lib/httpError.js';
import { spendLimit } from '../middleware/rateLimit.js';
import { withWebhooks } from '../services/webhooks/outbox.js';
import {
  applyPoolCreditTx,
  readPoolCreditSummaryTx,
  readPoolCreditEventTx,
} from '../services/poolCredit.js';

const router = Router();

router.get('/', donorAuth, async (req: Request, res: Response) => {
  const donor = await prisma.donor.findUnique({
    where: { id: req.donor!.id },
    include: {
      donations: {
        include: { channel: { select: { id: true, name: true, slug: true, event_id: true } } },
        orderBy: { created_at: 'desc' },
      },
      reward_claims: {
        include: { reward: true, variant: { select: { options: true } } },
        orderBy: { created_at: 'desc' },
      },
      poll_votes: {
        include: { poll: true, poll_option: true },
        orderBy: { created_at: 'desc' },
      },
      fund_contributions: {
        include: { target: true },
        orderBy: { created_at: 'desc' },
      },
      custom_entries: {
        include: { poll: true, option: true },
        orderBy: { created_at: 'desc' },
      },
      bids: {
        include: { auction: { select: { title: true, status: true } } },
        orderBy: { created_at: 'desc' },
      },
      auction_offers: {
        where: { status: 'SENT' },
        include: { auction: { select: { title: true } } },
        orderBy: { created_at: 'desc' },
      },
      auction_wins: {
        include: { auction: { select: { title: true } } },
        orderBy: { created_at: 'desc' },
      },
    },
  });
  if (!donor) return res.status(404).json({ error: 'Donor not found' });
  // Use the effective role resolved by donorAuth (ADMIN_EMAILS/MODERATOR_EMAILS
  // allowlists), not the raw persisted role from this fresh DB fetch.
  res.json({ ...donor, role: req.donor!.role });
});

router.get(
  '/pool-credits',
  donorAuth,
  handle('[pool-credit]', async (req, res) => {
    res.json(await prisma.$transaction((tx) => readPoolCreditSummaryTx(tx, req.donor!.id)));
  }),
);
router.get(
  '/pool-credits/:eventId',
  donorAuth,
  handle('[pool-credit]', async (req, res) => {
    res.json(
      await prisma.$transaction((tx) =>
        readPoolCreditEventTx(tx, req.donor!.id, String(req.params.eventId)),
      ),
    );
  }),
);
router.post(
  '/pool-credits/:eventId/apply',
  spendLimit,
  donorAuth,
  handle('[pool-credit]', async (req, res) => {
    res.json(
      await withWebhooks((tx, _emit, publisher) =>
        applyPoolCreditTx(tx, req.donor!.id, String(req.params.eventId), req.body, publisher),
      ),
    );
  }),
);

export default router;
