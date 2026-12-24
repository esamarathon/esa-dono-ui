import type { Request, Response, NextFunction } from 'express';
import { donorAuth } from './donorAuth.js';
import { hasModeratorAccess } from '../lib/roles.js';
import { parseCredential } from '../lib/authHeader.js';
import { authenticateServiceToken } from '../lib/serviceTokens.js';
import { setServiceTokenOnActiveSpan } from '../lib/tracing.js';

/**
 * Grants moderator-level access via any of (ADR-0004, ADR-0016):
 *  - `Authorization: Bearer key_admin_<key>` matching `ADMIN_API_KEY`
 *    (admin supersedes moderator)
 *  - `Authorization: Bearer key_mod_<key>` matching `MODERATOR_API_KEY`
 *    (operational fallback, independent of the magic-link/role system)
 *  - a Service token (`svc_<id>_<secret>`). Any valid token authenticates here;
 *    which routes it may reach is decided per route by `requireScope` (ADR-0016
 *    Decision 2).
 *  - an authenticated donor (session cookie or Bearer donor token) whose role
 *    is MODERATOR or ADMIN
 */
export async function moderatorAuth(req: Request, res: Response, next: NextFunction) {
  const cred = parseCredential(req);

  if (
    cred?.kind === 'admin-key' &&
    process.env.ADMIN_API_KEY &&
    cred.key === process.env.ADMIN_API_KEY
  ) {
    req.credential = { kind: 'admin-key' };
    return next();
  }

  if (
    cred?.kind === 'moderator-key' &&
    process.env.MODERATOR_API_KEY &&
    cred.key === process.env.MODERATOR_API_KEY
  ) {
    req.credential = { kind: 'moderator-key' };
    return next();
  }

  if (cred?.kind === 'service-token') {
    const token = await authenticateServiceToken(cred);
    if (!token) return res.status(401).json({ error: 'Invalid token' });
    req.credential = token;
    setServiceTokenOnActiveSpan(token.id, token.name);
    return next();
  }

  await donorAuth(req, res, () => {
    if (!hasModeratorAccess(req.donor?.role)) {
      return res.status(403).json({ error: 'Moderator access required' });
    }
    next();
  });
}
