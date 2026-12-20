import { Router } from 'express';
import prisma from '../lib/prisma.js';
import { handle } from '../lib/httpError.js';

const router = Router();

/** Public identity of an owning Event — never staff, donor or amount fields. */
const eventSelect = { id: true, name: true, slug: true, is_active: true } as const;

/**
 * The Event a reward, poll, target, auction or channel belongs to. A shared
 * incentive (no Channel) belongs to its Event directly (ADR-0012). An unknown
 * kind or id resolves to null. Inactive and ended Events resolve too — naming a
 * stale link's Event is the whole point (#398).
 */
async function findOwningEvent(kind: string, id: string) {
  switch (kind) {
    case 'reward':
      return (
        await prisma.reward.findUnique({
          where: { id },
          select: { event: { select: eventSelect } },
        })
      )?.event;
    case 'poll':
      return (
        await prisma.poll.findUnique({ where: { id }, select: { event: { select: eventSelect } } })
      )?.event;
    case 'target':
      return (
        await prisma.fundTarget.findUnique({
          where: { id },
          select: { event: { select: eventSelect } },
        })
      )?.event;
    case 'auction':
      return (
        await prisma.auction.findUnique({
          where: { id },
          select: { event: { select: eventSelect } },
        })
      )?.event;
    case 'channel':
      return (
        await prisma.channel.findUnique({
          where: { id },
          select: { event: { select: eventSelect } },
        })
      )?.event;
    default:
      return null;
  }
}

/**
 * GET /api/lookup/:kind/:id
 * Public stale-link resolver (#398): the owning Event of a reward, poll, target,
 * auction or channel id, as `{ kind, id, event: { id, name, slug, is_active } }`.
 * Unknown kinds and ids return 404.
 */
router.get(
  '/:kind/:id',
  handle('[lookup]', async (req, res) => {
    const { kind = '', id = '' } = req.params;
    const event = await findOwningEvent(kind, id);
    if (!event) return res.status(404).json({ error: 'Not found' });
    res.json({ kind, id, event });
  }),
);

export default router;
