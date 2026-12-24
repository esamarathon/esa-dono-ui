import type { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { METRICS_SCOPE } from '@dono/shared';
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
 * Gates `GET /api/metrics`. The endpoint is reachable through the public
 * nginx proxy like any other route (no network-level restriction) — access
 * control is entirely this bearer-token check plus the route's
 * `requireScope(METRICS_SCOPE)`, carried as `Authorization: Bearer
 * key_metrics_<key>` (ADR 0004 credential scheme) or a Service token carrying
 * `metrics:read` (ADR-0016).
 *
 * The surface is hidden (404) when nothing can reach it at all:
 * `METRICS_API_KEY` unset and no live Service token carrying `metrics:read`, so
 * metrics are never exposed unauthenticated (ADR-0016 Decision 5).
 */
export async function metricsAuth(req: Request, res: Response, next: NextFunction) {
  const configuredKey = process.env.METRICS_API_KEY;
  const cred = parseCredential(req);

  if (cred?.kind === 'metrics-key') {
    if (!configuredKey) return res.status(404).json({ error: 'Not found' });
    if (!timingSafeEqual(cred.key, configuredKey)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    req.credential = { kind: 'metrics-key' };
    return next();
  }

  if (cred?.kind === 'service-token') {
    const token = await authenticateServiceToken(cred);
    if (!token) return res.status(401).json({ error: 'Invalid token' });
    req.credential = token;
    setServiceTokenOnActiveSpan(token.id, token.name);
    return next();
  }

  const enabled = Boolean(configuredKey) || (await serviceTokenSurfaceEnabled(METRICS_SCOPE));
  return res.status(enabled ? 401 : 404).json({ error: enabled ? 'Unauthorized' : 'Not found' });
}
