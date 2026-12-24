import type { Request, Response, NextFunction } from 'express';
import type { ParamsDictionary } from 'express-serve-static-core';
import type { ServiceTokenScope } from '@dono/shared';
import type { RequestCredential } from '../lib/authHeader.js';

/**
 * Scope enforcement (ADR-0016 Decision 2). A route declares its one scope with
 * `requireScope('<surface>:<resource>')`; the returned middleware carries the
 * scope on `requiredScope`, which is what the router-stack coverage test
 * (`server/test/middleware/scopeCoverage.test.ts`) reads to fail any gated route
 * that declares nothing.
 *
 * Only a Service token is scope-checked. A donor session is authorized by role
 * (`adminAuth`/`moderatorAuth`) and an operational key by its class (ADR-0016
 * Decision 5); both are checked before this runs.
 *
 * The call signature is polymorphic in the route's params on purpose: a plain
 * typed `RequestHandler` would pin the route's params to `ParamsDictionary` and
 * turn every `req.params.x` behind it into `string | undefined`
 * (`noUncheckedIndexedAccess`). The generic keeps path-parameter typing intact.
 */
export interface ScopedMiddleware {
  <P = ParamsDictionary>(req: Request<P>, res: Response, next: NextFunction): void;
  requiredScope: string;
}

/**
 * Marker for routes that take no scope at all: only an ADMIN donor session or
 * the operational admin key may call them, because each could widen the calling
 * token (ADR-0016 Decision 4). That is token management (`admin:tokens` does not
 * exist), donor role changes and issuing a donor's session token. The coverage
 * test accepts it only on those routes.
 */
export const OPERATOR_ONLY = 'operator-only';

export function requireScope(scope: ServiceTokenScope): ScopedMiddleware {
  const middleware = <P>(req: Request<P>, res: Response, next: NextFunction): void => {
    const credential: RequestCredential | undefined = req.credential;
    if (!credential || credential.kind !== 'service-token') return next();
    if (credential.scopes.includes(scope)) return next();
    res.status(403).json({ error: 'Scope required', required: scope });
  };
  return Object.assign(middleware, { requiredScope: scope });
}

export function requireAdminOperator(): ScopedMiddleware {
  const middleware = <P>(req: Request<P>, res: Response, next: NextFunction): void => {
    // No Service token may widen itself (ADR-0016 Decision 4).
    if (req.credential?.kind === 'service-token') {
      res.status(403).json({ error: 'Operator access required' });
      return;
    }
    next();
  };
  return Object.assign(middleware, { requiredScope: OPERATOR_ONLY });
}
