import { Router, type Request, type Response } from 'express';
import { getActiveBanner } from '../services/banner.js';

const router = Router();

// Public banner read (#61/#100): minimal shape only — never `updated_by` or
// `is_active`. An inactive (or absent) banner answers the all-null shape.
router.get('/', async (_req: Request, res: Response) => {
  try {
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
  } catch (err) {
    console.error('Banner error:', err);
    res.status(500).json({ error: 'Failed to fetch banner' });
  }
});

export default router;
