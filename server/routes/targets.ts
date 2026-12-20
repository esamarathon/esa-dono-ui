import { Router, type Request, type Response } from 'express';
import type { Prisma } from '@prisma/client';
import prisma from '../lib/prisma.js';
import { donorAuth } from '../middleware/donorAuth.js';
import { spendLimit } from '../middleware/rateLimit.js';
import { contributeTargetTx } from '../services/spend.js';

const router = Router();

router.get('/', async (req: Request, res: Response) => {
  const targets = await prisma.fundTarget.findMany({
    where: { is_active: true, event: { is_active: true } },
    orderBy: { created_at: 'desc' },
  });
  res.json(targets);
});

router.post('/:id/contribute', spendLimit, donorAuth, async (req: Request, res: Response) => {
  try {
    const { amount_cents } = req.body;
    const { cost } = await prisma.$transaction((tx: Prisma.TransactionClient) =>
      contributeTargetTx(tx, req.donor!.id, req.params.id!, Number(amount_cents), {
        mode: 'wallet',
        channel_id: req.body.channel_id,
      }),
    );
    // #201: `cost` is what the target could take; 0 means it already reached its target.
    res.json({ success: true, cost });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ error: (err as Error).message });
  }
});

export default router;
