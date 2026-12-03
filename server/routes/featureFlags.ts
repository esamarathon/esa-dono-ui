import { PUBLIC_FEATURE_FLAG_NAMES } from '@dono/shared';
import { Router, type Request, type Response } from 'express';
import { isFeatureFlagEnabled } from '../services/featureFlags.js';

const router = Router();

// Public flags only (#93): a fixed, hand-picked shape — never the raw
// FeatureFlag table. A new flag is private by default; it becomes public only
// when deliberately marked public in `@dono/shared` `featureFlagNames.ts`.
const PUBLIC_FLAGS = PUBLIC_FEATURE_FLAG_NAMES;

router.get('/', async (_req: Request, res: Response) => {
  const entries = await Promise.all(
    PUBLIC_FLAGS.map(async (key) => [key, await isFeatureFlagEnabled(key)] as const),
  );
  res.json(Object.fromEntries(entries));
});

export default router;
