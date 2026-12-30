import type { Request, Response, NextFunction } from 'express';
import { authenticateDonor } from './donorAuth.js';

/**
 * Like `donorAuth`, but never rejects: if a valid session/Bearer donor token
 * is present it resolves `req.donor` (with effective role), otherwise it
 * passes through with `req.donor` undefined. Used on public read endpoints
 * that want to personalize a response (e.g. flag "you are the highest bidder")
 * without requiring login.
 */
export async function donorAuthOptional(req: Request, _res: Response, next: NextFunction) {
  const result = await authenticateDonor(req);
  if (result && 'donor' in result) {
    req.donor = result.donor;
    req.credential = { kind: 'donor', donorId: result.donor.id };
  }
  next();
}
