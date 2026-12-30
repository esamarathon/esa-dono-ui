import type { Request, Response, NextFunction } from 'express';
import type { Donor } from '@prisma/client';
import prisma from '../lib/prisma.js';
import { findSession } from '../services/auth.js';
import { resolveEffectiveRole } from '../lib/roles.js';
import { bearerDonorToken } from '../lib/authHeader.js';
import { readSessionCookie } from '../lib/session.js';
import { setDonorOnActiveSpan } from '../lib/tracing.js';

/**
 * The raw donor credential: the browser session cookie (primary) or, for
 * non-browser/API clients, the magic token in `Authorization: Bearer <token>`.
 * The legacy `?token=` query param is no longer accepted (ADR 0004).
 */
export function resolveDonorToken(req: Request): string | undefined {
  return readSessionCookie(req) ?? bearerDonorToken(req);
}

export type AuthenticatedDonor = Donor & {
  role: ReturnType<typeof resolveEffectiveRole>;
};

/**
 * The one donor lookup for every donor-aware route. `null` means no credential was
 * presented; a `status`/`error` pair is the exact response `donorAuth` would
 * send (401 invalid/expired token, 403 frozen account). Public read endpoints
 * that personalize on a donor identity must reuse this table instead of
 * hand-rolling the lookup (#67/S8): a frozen donor is never a usable donor.
 */
export async function authenticateDonor(
  req: Request,
): Promise<{ donor: AuthenticatedDonor } | { status: 401 | 403; error: string } | null> {
  const token = resolveDonorToken(req);
  if (!token) return null;
  // A cookie is only ever a session token and a Bearer value only ever a magic
  // token, so an emailed link does not work as a cookie.
  const session = readSessionCookie(req) ? await findSession(token) : null;
  const donor = readSessionCookie(req)
    ? session?.donor
    : await prisma.donor.findUnique({ where: { magic_token: token } });
  if (!donor) return { status: 401, error: 'Invalid token' };
  const expiresAt = session ? session.expires_at : donor.token_expires_at;
  if (expiresAt && new Date() > expiresAt) {
    return { status: 401, error: 'Token expired' };
  }
  if (donor.is_frozen) {
    return { status: 403, error: 'Account frozen' };
  }
  // Effective role is resolved per-request from ADMIN_EMAILS/MODERATOR_EMAILS
  // allowlists (never downgrading below the persisted role), gated on the
  // donor's verified email. Roles are never granted as a side effect of
  // donating — see resolveEffectiveRole() docs.
  return {
    donor: {
      ...donor,
      role: resolveEffectiveRole(donor.email, donor.role, donor.email_verified),
    },
  };
}

export async function donorAuth(req: Request, res: Response, next: NextFunction) {
  const result = await authenticateDonor(req);
  if (result === null) return res.status(401).json({ error: 'Token required' });
  if ('status' in result) return res.status(result.status).json({ error: result.error });
  req.donor = result.donor;
  req.credential = { kind: 'donor', donorId: result.donor.id };
  setDonorOnActiveSpan(result.donor.id, result.donor.email);
  next();
}
