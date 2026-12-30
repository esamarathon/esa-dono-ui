import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { httpMetrics } from '../../middleware/httpMetrics.js';
import { httpRequestsTotal } from '../../lib/metrics.js';

describe('httpMetrics middleware', () => {
  it('records request metrics and calls next', async () => {
    const app = express();
    app.use(httpMetrics);
    app.get('/ping', (_req, res) => res.json({ ok: true }));

    const res = await request(app).get('/ping');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });

    const { values } = await httpRequestsTotal.get();
    const recorded = values.find(
      (v) => v.labels.method === 'GET' && v.labels.route === '/ping' && v.labels.status === '200',
    );
    expect(recorded).toBeTruthy();
    expect(recorded!.value).toBeGreaterThan(0);
  });

  it('counts unmatched paths and mount-path case variants under one bounded label', async () => {
    const app = express();
    app.use(httpMetrics);
    const router = express.Router();
    router.get('/known', (_req, res) => res.json({ ok: true }));
    app.use('/api/bounded', router);

    await request(app).get('/scan-one');
    await request(app).get('/scan-two');
    await request(app).get('/API/Bounded/known');

    const { values } = await httpRequestsTotal.get();
    const routes = values.map((v) => v.labels.route);
    expect(routes).toContain('unmatched');
    expect(routes.filter((r) => String(r).includes('scan-'))).toEqual([]);
    expect(routes).toContain('/api/bounded/known');
    expect(routes).not.toContain('/API/Bounded/known');
  });
});
