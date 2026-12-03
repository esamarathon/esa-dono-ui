import { Router } from 'express';
import { getActiveBanner } from '../services/banner.js';
import { handle } from '../lib/httpError.js';

const router = Router();

// Public banner read (#61/#100): minimal shape only — never `updated_by` or
// `is_active`. An inactive (or absent) banner answers the all-null shape.
router.get(
  '/',
  handle('[banner]', async (_req, res) => {
    const banner = await getActiveBanner();
    res.json(
      banner
        ? {
            id: banner.id,
            message: banner.message,
            level: banner.level,
            updated_at: banner.updated_at,
          }
        : { id: null, message: null, level: null, updated_at: null },
    );
  }),
);

export default router;
