import { Router, type Request, type Response } from 'express';
import type { Prisma } from '@prisma/client';
import { unitKey } from '@dono/shared';
import prisma from '../lib/prisma.js';
import { donorAuth, resolveDonorToken } from '../middleware/donorAuth.js';
import { spendLimit } from '../middleware/rateLimit.js';
import { assertWalletSpendScopeTx, claimRewardTx } from '../services/spend.js';

const router = Router();

router.get('/', async (req: Request, res: Response) => {
  const rewards = await prisma.reward.findMany({
    where: { is_active: true },
    orderBy: { cost_cents: 'asc' },
    include: { variants: { where: { is_active: true }, orderBy: { sort_order: 'asc' } } },
  });
  // Per-account allowance for the stepper (#67): optional donor identity, best
  // effort — an absent or expired token just omits the field.
  const token = resolveDonorToken(req);
  const donor = token ? await prisma.donor.findUnique({ where: { magic_token: token } }) : null;
  const usable =
    donor && !(donor.token_expires_at && new Date() > donor.token_expires_at) ? donor : null;
  const claimedByUnit = new Map<string, number>();
  if (usable) {
    // Cap accounting counts EVERY claim row of the unit, reversed ones too —
    // a reversal frees stock, never the donor's lifetime quota (#67).
    for (const row of await prisma.rewardClaim.groupBy({
      by: ['reward_id', 'variant_id'],
      where: { donor_id: usable.id },
      _count: { _all: true },
    })) {
      claimedByUnit.set(unitKey(row.reward_id, row.variant_id), row._count._all);
    }
  }
  // The donor's remaining per-account allowance per sellable unit (#67).
  const remainingPerAccount = (
    rewardId: string,
    variantId: string | null,
    cap: number | null,
  ): number | null =>
    cap == null ? null : Math.max(0, cap - (claimedByUnit.get(unitKey(rewardId, variantId)) ?? 0));
  res.json(
    rewards.map((row) => {
      const { variants, ...reward } = row;
      return {
        ...reward,
        remaining_per_account: remainingPerAccount(row.id, null, reward.max_per_account),
        variants: variants.map((variant) => ({
          id: variant.id,
          options: variant.options,
          options_key: variant.options_key,
          sort_order: variant.sort_order,
          quantity_total: variant.quantity_total,
          quantity_claimed: variant.quantity_claimed,
          is_active: variant.is_active,
          remaining_per_account: remainingPerAccount(row.id, variant.id, reward.max_per_account),
        })),
      };
    }),
  );
});

router.post('/:id/claim', spendLimit, donorAuth, async (req: Request, res: Response) => {
  try {
    const quantity =
      Number.isInteger(req.body.quantity) && req.body.quantity > 0 ? req.body.quantity : 1;
    const variantId = typeof req.body.variant_id === 'string' ? req.body.variant_id : null;
    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await assertWalletSpendScopeTx(tx, req.body.channel_id, 'reward', req.params.id!);
      await claimRewardTx(
        tx,
        req.donor!.id,
        req.params.id!,
        variantId,
        req.body.claim_data,
        quantity,
      );
    });
    res.json({ success: true });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: (err as Error).message });
  }
});

export default router;
