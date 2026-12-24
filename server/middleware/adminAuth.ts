import type { Request, Response, NextFunction } from 'express';
import { donorAuth } from './donorAuth.js';
import { hasAdminAccess } from '../lib/roles.js';
import { parseCredential } from '../lib/authHeader.js';
import { authenticateServiceToken } from '../lib/serviceTokens.js';
import { setServiceTokenOnActiveSpan } from '../lib/tracing.js';

/**
 * Gates `/api/admin/*` on any of (ADR-0003, ADR-0004, ADR-0016):
 *  - the operational admin key, carried as `Authorization: Bearer key_admin_<key>`
 *    (an operator secret for scripting/bootstrapping — break-glass, full class
 *    permission, ADR-0016 Decision 5),
 *  - a Service token (`svc_<id>_<secret>`). Any valid token authenticates here;
 *    which routes it may reach is decided per route by `requireScope` (ADR-0016
 *    Decision 2), and token management takes no scope at all (`requireAdminOperator`),
 *  - an authenticated donor (session cookie or Bearer donor token) whose
 *    effective role is ADMIN (ADR-0003).
 */
export async function adminAuth(req: Request, res: Response, next: NextFunction) {
  const cred = parseCredential(req);
  if (
    cred?.kind === 'admin-key' &&
    process.env.ADMIN_API_KEY &&
    cred.key === process.env.ADMIN_API_KEY
  ) {
    req.credential = { kind: 'admin-key' };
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
    if (!hasAdminAccess(req.donor?.role)) {
      return res.status(403).json({ error: 'Admin access required' });
    }
    next();
  });
}
