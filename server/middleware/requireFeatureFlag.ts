import type { NextFunction, Request, Response } from 'express';
import { isFeatureFlagEnabled } from '../services/featureFlags.js';

/**
 * 404s every route it guards while the named feature flag is disabled (#94).
 * 404, not 403 — indistinguishable from a route that does not exist, so an
 * unauthenticated caller cannot probe for the existence of a gated feature
 * (#69 "HTTP semantics").
 */
export function requireFeatureFlag(name: string) {
  return async (_req: Request, res: Response, next: NextFunction) => {
    try {
      if (!(await isFeatureFlagEnabled(name))) {
        return res.status(404).json({ error: 'Not found' });
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
