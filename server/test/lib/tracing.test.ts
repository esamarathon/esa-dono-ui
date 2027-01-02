import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'http';
import request from 'supertest';
import type { AddressInfo } from 'net';

/** Exports real spans to a local collector and searches the bytes it receives. */
describe('exported traces', () => {
  let received = '';
  const collector = http.createServer((req, res) => {
    req.on('data', (chunk) => (received += chunk));
    req.on('end', () => res.end('{}'));
  });

  beforeAll(async () => {
    await new Promise<void>((resolve) => collector.listen(0, '127.0.0.1', resolve));
    const { port } = collector.address() as AddressInfo;
    vi.stubEnv('OTEL_TRACES_ENABLED', 'true');
    vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', `http://127.0.0.1:${port}`);
    vi.resetModules();
  });
  afterAll(() => {
    vi.unstubAllEnvs();
    collector.close();
  });

  it('hold the donor id but no pledge token', async () => {
    const tracing = await import('../../lib/tracing.js');
    tracing.getTracer();
    const app = express();
    app.use(tracing.tracingMiddleware);
    app.get('/api/pledge/:token', (_req, res) => {
      tracing.setDonorOnActiveSpan('donor-id-1');
      res.json({});
    });
    await request(app).get('/api/pledge/secret-token');

    await vi.waitFor(() => expect(received).toContain('donor-id-1'), { timeout: 9_000 });
    expect(received).toContain('/api/pledge/[REDACTED]');
    expect(received).not.toContain('secret-token');
  }, 10_000);
});
