import type { Router } from 'express';
import type { AuctionOffer, Prisma } from '@prisma/client';
import prisma from '../lib/prisma.js';
import { sendError } from '../lib/httpError.js';
import { deleteUploadByUrl } from '../lib/uploads.js';
import {
  parsePatch,
  patchAny,
  patchBool,
  patchDateOrNull,
  patchInt,
  patchIntOrNull,
  patchString,
  patchTextOrNull,
  type FieldParser,
} from '../lib/patchBody.js';
import { requireScope } from '../middleware/requireScope.js';
import { incentiveAllocationTx } from '../services/staffRead.js';
import {
  createReward,
  updateReward,
  createPoll,
  updatePoll,
  createPollOption,
  updatePollOption,
  createTarget,
  updateTarget,
  removeIncentive,
  incentiveEventId,
  keepEvent,
  type PollData,
  type RewardData,
  type RewardVariantInput,
  type TargetData,
} from '../services/incentiveLifecycle.js';
import {
  closeAuctionTx,
  cancelAuctionTx,
  reopenAuctionTx,
  skipCurrentOfferTx,
  resendCurrentOfferTx,
  withoutCheckoutUrl,
} from '../services/auction.js';

// PATCH bodies (#549): only the fields in the body change, unlike the PUT bodies'
// full-desired-state defaults — see lib/patchBody.ts. A body of `{ "is_active": … }`
// alone toggles an incentive at its source (Kollekt's Activate/Deactivate) without
// clearing `quantity_total`/`image_url`, resetting poll settings or replacing
// variant rows, with the same side effects and lifecycle messages as the same
// change through PUT. Sending `variants` still replaces the set; omitting the
// field leaves the rows unchanged.
const REWARD_PATCH: Record<string, FieldParser> = {
  title: patchString,
  description: patchTextOrNull,
  type: patchString,
  cost_cents: patchInt,
  quantity_total: patchIntOrNull,
  option_sets: patchAny,
  max_per_donation: patchIntOrNull,
  max_per_account: patchIntOrNull,
  is_active: patchBool,
  custom_type_label: patchTextOrNull,
  image_url: patchTextOrNull,
  channel_id: patchTextOrNull,
  event_id: patchString,
  variants: patchAny,
};

const POLL_PATCH: Record<string, FieldParser> = {
  title: patchString,
  description: patchTextOrNull,
  is_active: patchBool,
  ends_at: patchDateOrNull,
  allow_custom_entries: patchBool,
  max_entry_chars: patchIntOrNull,
  auto_approve: patchBool,
  channel_id: patchTextOrNull,
  event_id: patchString,
};

const TARGET_PATCH: Record<string, FieldParser> = {
  title: patchString,
  description: patchTextOrNull,
  target_cents: patchInt,
  is_active: patchBool,
  channel_id: patchTextOrNull,
  event_id: patchString,
  // Accepted only to fail with the service's explanation: completion is derived.
  is_complete: patchAny,
};

/**
 * Incentive management (rewards, polls, targets, auctions), identical for admins
 * and moderators, so both routers mount the same handlers. `role` only prefixes
 * the log tag of delete errors.
 *
 * Deliberately NOT here (they differ per role, or return donor email, which
 * only admin.ts may): GET /polls (moderator also includes custom entries),
 * DELETE /polls/options/:id and DELETE /targets/:id (admin reverses spends,
 * moderator removes), GET /auctions/:id/offers and /bids (admin includes donor
 * email), DELETE /auctions/:id (admin-only), and donations, claims and stats.
 */

export function mountIncentiveRoutes(router: Router, role: 'admin' | 'moderator'): void {
  // Rewards
  router.get('/rewards', requireScope(`${role}:rewards`), async (_req, res) => {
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

  router.post('/rewards', requireScope(`${role}:rewards`), async (req, res) => {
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

  router.put('/rewards/:id', requireScope(`${role}:rewards`), async (req, res) => {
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

  router.patch('/rewards/:id', requireScope(`${role}:rewards`), async (req, res) => {
    const patch: Partial<RewardData> & { variants?: RewardVariantInput[] } = parsePatch(
      req.body,
      REWARD_PATCH,
    );
    res.json(await updateReward(req.params.id, patch));
  });

  router.delete('/rewards/:id', requireScope(`${role}:rewards`), async (req, res) => {
    try {
      await removeIncentive('REWARD', req.params.id);
      res.json({ success: true });
    } catch (err) {
      sendError(res, err, `[${role}/rewards]`);
    }
  });

  // Polls
  router.post('/polls', requireScope(`${role}:polls`), async (req, res) => {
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

  router.put('/polls/:id', requireScope(`${role}:polls`), async (req, res) => {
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

  router.patch('/polls/:id', requireScope(`${role}:polls`), async (req, res) => {
    const patch: Partial<PollData> = parsePatch(req.body, POLL_PATCH);
    res.json(await updatePoll(req.params.id, patch));
  });

  router.delete('/polls/:id', requireScope(`${role}:polls`), async (req, res) => {
    try {
      await removeIncentive('POLL', req.params.id);
      res.json({ success: true });
    } catch (err) {
      sendError(res, err, `[${role}/polls]`);
    }
  });

  router.post('/polls/:id/options', requireScope(`${role}:polls`), async (req, res) => {
    // An option carries its image in the create request: no create-then-edit round trip.
    const option = await createPollOption(
      req.params.id,
      req.body.label,
      req.body.image_url ?? null,
    );
    res.json(option);
  });

  router.patch('/polls/options/:id', requireScope(`${role}:polls`), async (req, res) => {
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

  // Targets
  router.get('/targets', requireScope(`${role}:targets`), async (_req, res) => {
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

  router.post('/targets', requireScope(`${role}:targets`), async (req, res) => {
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

  router.put('/targets/:id', requireScope(`${role}:targets`), async (req, res) => {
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

  router.patch('/targets/:id', requireScope(`${role}:targets`), async (req, res) => {
    const patch: Partial<TargetData> & { is_complete?: unknown } = parsePatch(
      req.body,
      TARGET_PATCH,
    );
    res.json(await updateTarget(req.params.id, patch));
  });

  // Auctions
  router.get('/auctions', requireScope(`${role}:auctions`), async (_req, res) => {
    const auctions = await prisma.auction.findMany({
      orderBy: { created_at: 'desc' },
      include: { current_offer: true },
    });
    res.json(
      auctions.map((auction) => ({
        ...auction,
        current_offer: auction.current_offer && withoutCheckoutUrl(auction.current_offer),
      })),
    );
  });

  router.post('/auctions', requireScope(`${role}:auctions`), async (req, res) => {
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

  router.put('/auctions/:id', requireScope(`${role}:auctions`), async (req, res) => {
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
    (tx: Prisma.TransactionClient, id: string) => Promise<{ status?: string; offer?: AuctionOffer }>
  > = {
    reopen: reopenAuctionTx,
    close: closeAuctionTx,
    cancel: cancelAuctionTx,
    'skip-offer': skipCurrentOfferTx,
    'resend-offer': resendCurrentOfferTx,
  };
  for (const [action, run] of Object.entries(auctionActions)) {
    router.post(`/auctions/:id/${action}`, requireScope(`${role}:auctions`), async (req, res) => {
      try {
        const result = await prisma.$transaction((tx) => run(tx, req.params.id));
        res.json({
          success: true,
          ...result,
          ...(result.offer ? { offer: withoutCheckoutUrl(result.offer) } : {}),
        });
      } catch (err) {
        sendError(res, err, '[auctions]');
      }
    });
  }
}
