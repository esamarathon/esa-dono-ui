import { Router, type Request, type Response } from 'express';
import type { Prisma } from '@prisma/client';
import { remainingQuota, unitKey } from '@dono/shared';
import prisma from '../lib/prisma.js';
import { authenticateDonor, donorAuth } from '../middleware/donorAuth.js';
import { spendLimit } from '../middleware/rateLimit.js';
import {
  assertWalletSpendScopeTx,
  claimedUnitsByDonorTx,
  claimRewardTx,
} from '../services/spend.js';

const router = Router();

router.get('/', async (req: Request, res: Response) => {
  // Per-account allowance for the stepper (#67): optional donor identity with
  // exactly donorAuth's treatment (S8) — a presented credential that is
  // invalid, expired or frozen gets the same answer as on any donor route; an
  // absent one gets the public catalog without allowances.
  const auth = await authenticateDonor(req);
  if (auth && 'status' in auth) return res.status(auth.status).json({ error: auth.error });
  const donor = auth?.donor ?? null;
  const rewards = await prisma.reward.findMany({
    where: { is_active: true },
    orderBy: { cost_cents: 'asc' },
    include: { variants: { where: { is_active: true }, orderBy: { sort_order: 'asc' } } },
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
