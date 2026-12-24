import type { Request, Response, NextFunction } from 'express';

/**
 * Deprecated #510 aliases: the catalog is "target" now. Pre-rename paths keep
 * working by silent rewrite — no redirect hop, old clients and shared links
 * unaffected. A segment ends at `/`, `?` or the end of the path, so
 * `/api/goals?x=1` is rewritten and `/api/goalsx` is not. Mount before the routers.
 */
export const LEGACY_PATH_REWRITES: ReadonlyArray<[RegExp, string]> = [
  [/^\/api\/goals(?=[/?]|$)/, '/api/targets'],
  [/^\/api\/admin\/goals(?=[/?]|$)/, '/api/admin/targets'],
  [/^\/api\/moderator\/goals(?=[/?]|$)/, '/api/moderator/targets'],
  [/^\/api\/pledge\/default-goal\//, '/api/pledge/default-target/'],
  [/^\/api\/lookup\/goal\//, '/api/lookup/target/'],
];

export function legacyPathRewrite(req: Request, _res: Response, next: NextFunction) {
  for (const [pattern, replacement] of LEGACY_PATH_REWRITES) {
    if (pattern.test(req.url)) {
      req.url = req.url.replace(pattern, replacement);
      break;
    }
  }
  next();
}
