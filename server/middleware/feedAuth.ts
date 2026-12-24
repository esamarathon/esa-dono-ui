import type { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { FEED_SCOPE } from '@dono/shared';
import { parseCredential } from '../lib/authHeader.js';
import { authenticateServiceToken, serviceTokenSurfaceEnabled } from '../lib/serviceTokens.js';
import { setServiceTokenOnActiveSpan } from '../lib/tracing.js';

function timingSafeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Gates `GET /api/feed/donations` (CONTEXT.md: the Donation feed). Like
 * `/api/metrics` it is reachable through the public proxy, so access control is
 * entirely this bearer check plus the route's `requireScope(FEED_SCOPE)`:
 * `Authorization: Bearer key_feed_<key>` (ADR-0004 credential scheme) or a
 * Service token carrying `feed:read` (ADR-0016). Its own read-only credential —
 * never the admin or moderator key, which would hand a consumer far more than a
 * feed.
 *
 * A feed is a bulk export of donor display names, comments and reward claim
 * answers, so it is never anonymous. The surface is hidden (404) when nothing
 * can reach it at all: `FEED_API_KEY` unset and no live Service token carrying
 * `feed:read` (issue #118, ADR-0016 Decision 5).
 */
export async function feedAuth(req: Request, res: Response, next: NextFunction) {
  const configuredKey = process.env.FEED_API_KEY;
  const cred = parseCredential(req);

  if (cred?.kind === 'feed-key') {
    if (!configuredKey) return res.status(404).json({ error: 'Not found' });
    if (!timingSafeEqual(cred.key, configuredKey)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    req.credential = { kind: 'feed-key' };
    return next();
  }

  if (cred?.kind === 'service-token') {
    const token = await authenticateServiceToken(cred);
    if (!token) return res.status(401).json({ error: 'Invalid token' });
    req.credential = token;
    setServiceTokenOnActiveSpan(token.id, token.name);
    return next();
  }

  const enabled = Boolean(configuredKey) || (await serviceTokenSurfaceEnabled(FEED_SCOPE));
  return res.status(enabled ? 401 : 404).json({ error: enabled ? 'Unauthorized' : 'Not found' });
}
