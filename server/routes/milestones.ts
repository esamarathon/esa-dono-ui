import { Router } from 'express';
import { handle, httpError } from '../lib/httpError.js';
import { listPublicMilestones } from '../services/milestones.js';

/**
 * Public milestones (#499): `GET /api/milestones?event=<id>[&channel=<id>]`.
 * Without `channel`, the Event's own milestones; with it, only that Channel's.
 */
const router = Router();

const id = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

router.get(
  '/',
  handle('[milestones]', async (req, res) => {
    const event = id(req.query.event);
    if (!event) throw httpError(400, 'event is required');
    res.json(await listPublicMilestones(event, id(req.query.channel) ?? null));
  }),
);

export default router;
