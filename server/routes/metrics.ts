import { Router } from 'express';
import { METRICS_SCOPE } from '@dono/shared';
import { register } from '../lib/metrics.js';
import { metricsAuth } from '../middleware/metricsAuth.js';
import { metricsLimit } from '../middleware/rateLimit.js';
import { requireScope } from '../middleware/requireScope.js';

/**
 * `GET /api/metrics` (docs/webhooks-and-metrics.md): Prometheus text format on
 * its own credential — the operational `key_metrics_<METRICS_API_KEY>` or a
 * Service token carrying `metrics:read` (ADR-0004 scheme, ADR-0016) — with no
 * network-level restriction. Kept as its own router so every gated route is
 * walkable by the scope-coverage test (`server/test/middleware/scopeCoverage.test.ts`).
 */
const router = Router();

router.get('/', metricsLimit, metricsAuth, requireScope(METRICS_SCOPE), async (_req, res) => {
  res.setHeader('Content-Type', register.contentType);
  res.send(await register.metrics());
});

export default router;
