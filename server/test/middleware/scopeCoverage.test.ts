import { describe, expect, it } from 'vitest';
import { SERVICE_TOKEN_SCOPES } from '@dono/shared';
import adminRouter from '../../routes/admin.js';
import feedRouter from '../../routes/feed.js';
import metricsRouter from '../../routes/metrics.js';
import moderatorRouter from '../../routes/moderator.js';
import { OPERATOR_ONLY } from '../../middleware/requireScope.js';

/**
 * Fail closed for scopes (ADR-0016, issue #561): every gated route must declare
 * exactly one Scope — or, on `/tokens` alone, `OPERATOR_ONLY`, because token
 * management is deliberately not a scope. This walks the real Express router
 * stacks, so a new route that declares nothing fails here (CI-level deny by
 * default; runtime deny by default would need every route behind a wrapper).
 */

type HandlerLayer = { handle: { requiredScope?: string } };
type RouteLayer = {
  route: { path: string; methods: Record<string, boolean>; stack: HandlerLayer[] };
};
type RouterWithStack = { stack: Array<RouteLayer | { route?: undefined }> };

function declarations(router: unknown): Array<{
  method: string;
  path: string;
  scopes: string[];
}> {
  const out: Array<{ method: string; path: string; scopes: string[] }> = [];
  for (const layer of (router as RouterWithStack).stack) {
    if (!layer.route) continue;
    const scopes = layer.route.stack
      .map((handler) => handler.handle.requiredScope)
      .filter((scope): scope is string => Boolean(scope));
    for (const method of Object.keys(layer.route.methods)) {
      out.push({ method: method.toUpperCase(), path: layer.route.path, scopes });
    }
  }
  return out;
}

const CASES: Array<{ name: string; router: unknown; surface: string }> = [
  { name: 'admin', router: adminRouter, surface: 'admin:' },
  { name: 'moderator', router: moderatorRouter, surface: 'moderator:' },
  { name: 'feed', router: feedRouter, surface: 'feed:' },
  { name: 'metrics', router: metricsRouter, surface: 'metrics:' },
];

describe('scope declarations', () => {
  for (const { name, router, surface } of CASES) {
    describe(`${name} routes`, () => {
      const routes = declarations(router);

      it('are all gated (the router is non-empty)', () => {
        expect(routes.length).toBeGreaterThan(0);
      });

      it('declare exactly one Scope each, from their own surface', () => {
        const offenders = routes.filter((route) => {
          const [scope, ...rest] = route.scopes;
          if (!scope || rest.length > 0) return true;
          if (scope === OPERATOR_ONLY) return false;
          // The name must be in the vocabulary, not just carry the prefix.
          return !scope.startsWith(surface) || !SERVICE_TOKEN_SCOPES.includes(scope as never);
        });
        expect(
          offenders,
          `routes without exactly one '${surface}*' scope: ${JSON.stringify(offenders)}`,
        ).toEqual([]);
      });

      it('use the operator marker only where there is no scope (token management)', () => {
        const operatorMarked = routes.filter((route) => route.scopes[0] === OPERATOR_ONLY);
        for (const route of operatorMarked) {
          expect(route.path.startsWith('/tokens'), `${route.method} ${route.path}`).toBe(true);
        }
        if (name !== 'admin') expect(operatorMarked).toEqual([]);
      });
    });
  }
});
