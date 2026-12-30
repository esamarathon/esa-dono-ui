import type { Request, Response, NextFunction } from 'express';
import { httpRequestDuration, httpRequestsTotal } from '../lib/metrics.js';

/**
 * Records request duration/count for every request. Uses the matched Express
 * route pattern (e.g. `/api/admin/donors/:id`) rather than the raw URL as the
 * `route` label, to keep cardinality bounded — raw URLs with IDs would create
 * an unbounded number of time series. A path that no route matched is client
 * input, so all of them share one label; the mount path is lower-cased because
 * Express matches it in any case but reports it as the client sent it.
 */
export function httpMetrics(req: Request, res: Response, next: NextFunction) {
  const start = process.hrtime.bigint();

  res.on('finish', () => {
    const durationSeconds = Number(process.hrtime.bigint() - start) / 1e9;
    // Undefined when no router took the request, whatever the Express types say.
    const mountPath = (req.baseUrl ?? '').toLowerCase();
    const route = req.route?.path ? `${mountPath}${req.route.path}` : mountPath || 'unmatched';
    const labels = { method: req.method, route, status: String(res.statusCode) };
    httpRequestDuration.observe(labels, durationSeconds);
    httpRequestsTotal.inc(labels);
  });

  next();
}
