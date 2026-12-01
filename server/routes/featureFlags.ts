import { Router, type Request, type Response } from 'express';
import { isFeatureFlagEnabled } from '../services/featureFlags.js';

const router = Router();

// Public flags only (#93): a fixed, hand-picked shape — never the raw
// FeatureFlag table. A new flag is private by default; it becomes public only
// when someone deliberately adds it here (a flag may gate an admin-only path
// and must not be exposed at all).
const PUBLIC_FLAGS = ['auctions', 'feedback', 'seasonal-themes'] as const;

router.get('/', async (_req: Request, res: Response) => {
  const entries = await Promise.all(
    PUBLIC_FLAGS.map(async (key) => [key, await isFeatureFlagEnabled(key)] as const),
  );
  res.json(Object.fromEntries(entries));
});

export default router;
