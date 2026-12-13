import type { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { parseCredential } from '../lib/authHeader.js';

function timingSafeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Gates `GET /api/feed/donations` (CONTEXT.md: the Donation feed). Like
 * `/api/metrics` it is reachable through the public proxy, so access control is
 * entirely this bearer check: `Authorization: Bearer key_feed_<key>` (ADR-0004
 * credential scheme). The key is its own read-only credential — never the admin
 * or moderator key, which would hand a consumer far more than a feed.
 *
 * A feed is a bulk export of donor display names, comments and reward claim
 * answers, so it is never anonymous. If `FEED_API_KEY` is unset, the feed is
 * treated as disabled and always returns 404 (issue #118).
 */
export function feedAuth(req: Request, res: Response, next: NextFunction) {
  const configuredKey = process.env.FEED_API_KEY;
  if (!configuredKey) return res.status(404).json({ error: 'Not found' });

  const cred = parseCredential(req);
  if (cred?.kind === 'feed-key' && timingSafeEqual(cred.key, configuredKey)) {
    return next();
  }
  return res.status(401).json({ error: 'Unauthorized' });
}
