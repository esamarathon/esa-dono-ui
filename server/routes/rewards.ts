import { Router, type Request, type Response } from 'express';
import type { Prisma } from '@prisma/client';
import { remainingQuota, unitKey } from '@dono/shared';
import prisma from '../lib/prisma.js';
import { authenticateDonor, donorAuth } from '../middleware/donorAuth.js';
import { spendLimit } from '../middleware/rateLimit.js';
import { claimedUnitsByDonorTx, claimRewardTx } from '../services/spend.js';

const router = Router();

router.get('/', async (req: Request, res: Response) => {
  // Per-account allowance for the stepper (#67): optional donor identity. This
  // is a public read, and magic tokens rotate on every login and admin revoke,
  // so an unknown or expired credential (401) is just an anonymous visitor:
  // the catalog loads without allowances instead of breaking the donate page.
  // A FROZEN account (403) is still refused, exactly as on any donor route
  // (S8: a frozen donor is never a usable donor).
  const auth = await authenticateDonor(req);
  if (auth && 'status' in auth && auth.status === 403) {
    return res.status(auth.status).json({ error: auth.error });
  }
  const donor = auth && 'donor' in auth ? auth.donor : null;
  const rewards = await prisma.reward.findMany({
    where: { is_active: true, event: { is_active: true } },
    orderBy: { cost_cents: 'asc' },
    // Every variant row, with is_active: a reward whose variants are all
    // inactive must not look variant-less, because the server has no base unit
    // for it (#67). Clients filter on is_active, as for the pool-credit catalog.
    include: { variants: { orderBy: { sort_order: 'asc' } } },
  });
  const claimedByUnit = donor
    ? await claimedUnitsByDonorTx(prisma, donor.id)
    : new Map<string, number>();
  // The donor's remaining per-account allowance per sellable unit (#67).
  const remainingPerAccount = (
    rewardId: string,
    variantId: string | null,
    cap: number | null,
  ): number | null => remainingQuota(cap, claimedByUnit.get(unitKey(rewardId, variantId)) ?? 0);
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
    await prisma.$transaction((tx: Prisma.TransactionClient) =>
      claimRewardTx(tx, req.donor!.id, req.params.id!, variantId, req.body.claim_data, quantity, {
        mode: 'wallet',
        channel_id: req.body.channel_id,
      }),
    );
    res.json({ success: true });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: (err as Error).message });
  }
});

export default router;
