import type { Router } from 'express';
import type { Prisma } from '@prisma/client';
import prisma from '../lib/prisma.js';
import { sendError } from '../lib/httpError.js';
import { deleteUploadByUrl } from '../lib/uploads.js';
import { incentiveAllocationTx } from '../services/staffRead.js';
import {
  createReward,
  updateReward,
  createPoll,
  updatePoll,
  createPollOption,
  createTarget,
  updateTarget,
  removeIncentive,
  incentiveEventId,
  keepEvent,
} from '../services/incentiveLifecycle.js';
import {
  closeAuctionTx,
  cancelAuctionTx,
  reopenAuctionTx,
  skipCurrentOfferTx,
  resendCurrentOfferTx,
} from '../services/auction.js';

/**
 * Incentive management (rewards, polls, targets, auctions), identical for admins
 * and moderators, so both routers mount the same handlers. `role` only prefixes
 * the log tag of delete errors.
 *
 * Deliberately NOT here (they differ per role, or return donor email, which
 * only admin.ts may): GET /polls (moderator also includes custom entries),
 * PATCH /polls/options/:id (admin also sets image_url), DELETE
 * /polls/options/:id and DELETE /targets/:id (admin reverses spends, moderator
 * removes), GET /auctions/:id/offers and /bids (admin includes donor email),
 * DELETE /auctions/:id (admin-only), and donations, claims and stats.
 */
export function mountIncentiveRoutes(router: Router, role: 'admin' | 'moderator'): void {
  // Rewards
  router.get('/rewards', async (_req, res) => {
    res.json(
      await prisma.$transaction(async (tx) =>
        Promise.all(
          (await tx.reward.findMany({ orderBy: { created_at: 'desc' } })).map(async (row) => ({
            ...row,
            ...(await incentiveAllocationTx(tx, 'reward', row.id)),
            variants: await tx.rewardVariant.findMany({
              where: { reward_id: row.id },
              orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
            }),
          })),
        ),
      ),
    );
  });

  router.post('/rewards', async (req, res) => {
    const {
      title,
      description,
      type,
      cost_cents,
      quantity_total,
      is_active,
      custom_type_label,
      image_url,
      channel_id,
      event_id,
      option_sets,
      max_per_donation,
      max_per_account,
      variants,
    } = req.body;
    const reward = await createReward({
      title,
      description,
      type,
      cost_cents,
      quantity_total: quantity_total ?? null,
      is_active: is_active ?? true,
      custom_type_label,
      image_url: image_url || null,
      channel_id: channel_id ?? null,
      event_id,
      option_sets: option_sets ?? null,
      max_per_donation: max_per_donation ?? null,
      max_per_account: max_per_account ?? null,
      variants,
    });
    res.json(reward);
  });

  router.put('/rewards/:id', async (req, res) => {
    const {
      title,
      description,
      type,
      cost_cents,
      quantity_total,
      is_active,
      custom_type_label,
      image_url,
      channel_id,
      event_id,
      option_sets,
      max_per_donation,
      max_per_account,
      variants,
    } = req.body;
    const reward = await updateReward(req.params.id, {
      title,
      description,
      type,
      cost_cents,
      quantity_total: quantity_total ?? null,
      is_active,
      custom_type_label,
      image_url: image_url || null,
      channel_id,
      event_id,
      option_sets,
      max_per_donation,
      max_per_account,
      variants,
    });
    res.json(reward);
  });

  router.delete('/rewards/:id', async (req, res) => {
    try {
      await removeIncentive('REWARD', req.params.id);
      res.json({ success: true });
    } catch (err) {
      sendError(res, err, `[${role}/rewards]`);
    }
  });

  // Polls
  router.post('/polls', async (req, res) => {
    const {
      title,
      description,
      is_active,
      ends_at,
      options,
      allow_custom_entries,
      max_entry_chars,
      auto_approve,
      channel_id,
      event_id,
    } = req.body;
    const poll = await createPoll({
      title,
      description,
      is_active: is_active ?? true,
      ends_at: ends_at ? new Date(ends_at) : null,
      allow_custom_entries: allow_custom_entries ?? false,
      max_entry_chars: max_entry_chars ?? null,
      auto_approve: auto_approve ?? true,
      channel_id: channel_id ?? null,
      event_id,
      options: options?.length
        ? { create: options.map((o: { label: string }) => ({ label: o.label })) }
        : undefined,
    });
    res.json(poll);
  });

  router.put('/polls/:id', async (req, res) => {
    const {
      title,
      description,
      is_active,
      ends_at,
      allow_custom_entries,
      max_entry_chars,
      auto_approve,
      channel_id,
      event_id,
    } = req.body;
    const poll = await updatePoll(req.params.id, {
      title,
      description,
      is_active,
      ends_at: ends_at ? new Date(ends_at) : null,
      allow_custom_entries: allow_custom_entries ?? false,
      max_entry_chars: max_entry_chars ?? null,
      auto_approve: auto_approve ?? true,
      channel_id,
      event_id,
    });
    res.json(poll);
  });

  router.delete('/polls/:id', async (req, res) => {
    try {
      await removeIncentive('POLL', req.params.id);
      res.json({ success: true });
    } catch (err) {
      sendError(res, err, `[${role}/polls]`);
    }
  });

  router.post('/polls/:id/options', async (req, res) => {
    const option = await createPollOption(req.params.id, req.body.label);
    res.json(option);
  });

  // Targets
  router.get('/targets', async (_req, res) => {
    res.json(
      await prisma.$transaction(async (tx) =>
        Promise.all(
          (await tx.fundTarget.findMany({ orderBy: { created_at: 'desc' } })).map(async (row) => ({
            ...row,
            ...(await incentiveAllocationTx(tx, 'target', row.id)),
          })),
        ),
      ),
    );
  });

  router.post('/targets', async (req, res) => {
    const { title, description, target_cents, is_active, channel_id, event_id, is_complete } =
      req.body;
    const target = await createTarget({
      is_complete,
      title,
      description,
      target_cents,
      is_active: is_active ?? true,
      channel_id: channel_id ?? null,
      event_id,
    });
    res.json(target);
  });

  router.put('/targets/:id', async (req, res) => {
    const { title, description, target_cents, is_active, is_complete, channel_id, event_id } =
      req.body;
    const target = await updateTarget(req.params.id, {
      title,
      description,
      target_cents,
      is_active,
      is_complete,
      channel_id,
      event_id,
    });
    res.json(target);
  });

  // Auctions
  router.get('/auctions', async (_req, res) => {
    res.json(
      await prisma.auction.findMany({
        orderBy: { created_at: 'desc' },
        include: { current_offer: true },
      }),
    );
  });

  router.post('/auctions', async (req, res) => {
    const {
      title,
      description,
      type,
      custom_type_label,
      image_url,
      starting_price_cents,
      min_increment_cents,
      ends_at,
      is_active,
      channel_id,
      event_id,
    } = req.body;
    if (!title || !type || !starting_price_cents || !min_increment_cents || !ends_at) {
      return res.status(400).json({
        error: 'title, type, starting_price_cents, min_increment_cents, and ends_at are required',
      });
    }
    const auction = await prisma.auction.create({
      data: {
        title,
        description,
        type,
        custom_type_label,
        image_url: image_url || null,
        starting_price_cents,
        min_increment_cents,
        ends_at: new Date(ends_at),
        is_active: is_active ?? true,
        channel_id: channel_id || null,
        event_id: await incentiveEventId(prisma, { channel_id: channel_id || null, event_id }),
      },
    });
    res.json(auction);
  });

  router.put('/auctions/:id', async (req, res) => {
    const {
      title,
      description,
      type,
      custom_type_label,
      image_url,
      starting_price_cents,
      min_increment_cents,
      ends_at,
      is_active,
      channel_id,
      event_id,
    } = req.body;
    const existing = await prisma.auction.findUnique({
      where: { id: req.params.id },
      select: { image_url: true, status: true, event_id: true },
    });
    if (!existing) return res.status(404).json({ error: 'Auction not found' });
    await keepEvent(prisma, { channel_id: channel_id || null, event_id }, existing);
    if (existing.image_url !== (image_url || null)) {
      await deleteUploadByUrl(existing.image_url);
    }
    const auction = await prisma.auction.update({
      where: { id: req.params.id },
      data: {
        title,
        description,
        type,
        custom_type_label,
        image_url: image_url || null,
        // Pricing/deadline are only safe to change while bidding is still open.
        ...(existing.status === 'OPEN'
          ? {
              starting_price_cents,
              min_increment_cents,
              ends_at: ends_at ? new Date(ends_at) : undefined,
            }
          : {}),
        is_active,
        channel_id: channel_id || null,
      },
    });
    res.json(auction);
  });

  const auctionActions: Record<
    string,
    (tx: Prisma.TransactionClient, id: string) => Promise<object>
  > = {
    reopen: reopenAuctionTx,
    close: closeAuctionTx,
    cancel: cancelAuctionTx,
    'skip-offer': skipCurrentOfferTx,
    'resend-offer': resendCurrentOfferTx,
  };
  for (const [action, run] of Object.entries(auctionActions)) {
    router.post(`/auctions/:id/${action}`, async (req, res) => {
      try {
        const result = await prisma.$transaction((tx) => run(tx, req.params.id));
        res.json({ success: true, ...result });
      } catch (err) {
        const status = (err as { status?: number }).status || 500;
        res.status(status).json({ error: (err as Error).message });
      }
    });
  }
}
