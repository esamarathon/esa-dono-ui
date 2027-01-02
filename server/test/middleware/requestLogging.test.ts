import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import http from 'http';
import type { AddressInfo } from 'net';
import { REDACTED, redactUrl } from '@dono/shared';
import { requestLogger, formatRequestLine, isHealthUrl } from '../../middleware/requestLogging.js';

/** Tiny polling helper so the abort test does not rely on fixed sleeps. */
async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function makeApp(options: Parameters<typeof requestLogger>[0] = {}) {
  const lines: string[] = [];
  const app = express();
  app.use(requestLogger({ write: (line) => lines.push(line), color: false, ...options }));
  app.get('/ping', (_req, res) => res.json({ ok: true }));
  app.get('/boom', () => {
    throw new Error('kaboom');
  });
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  // Keep express's default error handler (which prints the stack to stderr)
  // out of the test output.
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) =>
    res.status(500).json({ error: err.message }),
  );
  return { app, lines };
}

describe('redactUrl', () => {
  it('redacts ?token= values', () => {
    expect(redactUrl('/api/donor?token=abc')).toBe(`/api/donor?token=${REDACTED}`);
  });

  it('redacts only sensitive params in a multi-param query, preserving order', () => {
    expect(redactUrl('/api/x?page=2&token=abc&sort=name')).toBe(
      `/api/x?page=2&token=${REDACTED}&sort=name`,
    );
  });

  it('redacts every occurrence of a repeated sensitive param', () => {
    expect(redactUrl('/api/x?token=a&x=1&token=b')).toBe(
      `/api/x?token=${REDACTED}&x=1&token=${REDACTED}`,
    );
  });

  it('redacts api_key, key, access_token and code, case-insensitively', () => {
    expect(redactUrl('/api/x?api_key=s&key=s&access_token=s&code=s')).toBe(
      `/api/x?api_key=${REDACTED}&key=${REDACTED}&access_token=${REDACTED}&code=${REDACTED}`,
    );
    expect(redactUrl('/api/x?TOKEN=s')).toBe(`/api/x?TOKEN=${REDACTED}`);
  });

  it('redacts empty and valueless sensitive params but leaves other values untouched', () => {
    expect(redactUrl('/api/x?token=')).toBe(`/api/x?token=${REDACTED}`);
    expect(redactUrl('/api/x?token')).toBe(`/api/x?token=${REDACTED}`);
    expect(redactUrl('/api/x?redirect=%2Fa%20b&q=a&b')).toBe('/api/x?redirect=%2Fa%20b&q=a&b');
  });

  it('leaves URLs without a query string unchanged', () => {
    expect(redactUrl('/api/health')).toBe('/api/health');
    expect(redactUrl('/')).toBe('/');
  });
});

describe('formatRequestLine', () => {
  it('formats a concise one-line record', () => {
    expect(formatRequestLine({ method: 'GET', url: '/api/x', status: 200, durationMs: 12 })).toBe(
      'GET /api/x 200 12ms',
    );
  });

  it('ANSI-colours the status code when asked', () => {
    expect(
      formatRequestLine(
        { method: 'GET', url: '/api/x', status: 500, durationMs: 1 },
        { color: true },
      ),
    ).toBe('GET /api/x \u001b[31m500\u001b[0m 1ms');
  });
});

describe('isHealthUrl', () => {
  it('matches the health path, with or without a query string, and nothing else', () => {
    expect(isHealthUrl('/api/health')).toBe(true);
    expect(isHealthUrl('/api/health?x=1')).toBe(true);
    expect(isHealthUrl('/api/healthz')).toBe(false);
    expect(isHealthUrl('/api/campaign')).toBe(false);
  });
});

describe('requestLogger', () => {
  it('logs JSON with method, redacted url, status and response time in production mode', async () => {
    const { app, lines } = makeApp({ json: true });

    const res = await request(app)
      .get('/ping?token=SECRET&page=2')
      .set('Cookie', 'session=secret')
      .set('User-Agent', 'vitest-agent');

    // The request still completes normally.
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });

    expect(lines).toHaveLength(1);
    const line = lines[0]!;
    expect(line.endsWith('\n')).toBe(true);
    // Sensitive values never appear anywhere in the output.
    expect(line).not.toContain('SECRET');
    expect(line).not.toContain('session=secret');

    const parsed = JSON.parse(line);
    expect(parsed.level).toBe('info');
    expect(parsed.req.method).toBe('GET');
    expect(parsed.req.url).toBe(`/ping?token=${REDACTED}&page=2`);
    expect(parsed.res.status).toBe(200);
    // Bounded request fields include remote IP and user agent...
    expect(parsed.req.remote_ip).toBeTruthy();
    expect(parsed.req.user_agent).toBe('vitest-agent');
    // ...but never headers, cookies or bodies.
    expect(parsed.req.headers).toBeUndefined();
    expect(parsed.req.cookie).toBeUndefined();
    expect(typeof parsed.responseTime).toBe('number');
    expect(parsed.responseTime).toBeGreaterThanOrEqual(0);
  });

  it('logs the Service token id and name set by later auth middleware, on success and error', async () => {
    const lines: string[] = [];
    const app = express();
    app.use(requestLogger({ json: true, write: (line) => lines.push(line) }));
    // Auth runs after the logger, as in server/index.ts.
    app.use((req, _res, next) => {
      req.credential = {
        kind: 'service-token',
        id: 'token-id',
        name: 'fulfilment',
        scopes: ['admin:claims'],
      };
      next();
    });
    app.get('/ping', (_req, res) => res.json({ ok: true }));
    app.get('/fail', (_req, res) => res.status(500).json({ error: 'failed' }));

    await request(app).get('/ping');
    await request(app).get('/fail');

    expect(lines).toHaveLength(2);
    for (const line of lines) {
      const parsed = JSON.parse(line);
      expect(parsed.service_token).toEqual({ id: 'token-id', name: 'fulfilment' });
      expect(typeof parsed.responseTime).toBe('number');
    }
    expect(JSON.parse(lines[1]!).res.status).toBe(500);
  });

  it('logs a concise human-readable line in development mode', async () => {
    const { app, lines } = makeApp({ json: false });

    await request(app).get('/ping?token=SECRET');

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^GET \/ping\?token=\[REDACTED\] 200 \d+ms\n$/);
  });

  it('colours the status code when color is enabled', async () => {
    const { app, lines } = makeApp({ json: false, color: true });

    await request(app).get('/ping');

    expect(lines[0]).toContain('\u001b[32m200\u001b[0m');
  });

  it('suppresses /api/health by default and logs everything else', async () => {
    const { app, lines } = makeApp({ json: false, logHealth: false });

    await request(app).get('/api/health');
    expect(lines).toHaveLength(0);

    await request(app).get('/ping');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^GET \/ping 200 \d+ms\n$/);
  });

  it('logs /api/health when configured to', async () => {
    const { app, lines } = makeApp({ json: false, logHealth: true });

    await request(app).get('/api/health');

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^GET \/api\/health 200 \d+ms\n$/);
  });

  it('logs errors at error level with the status recorded', async () => {
    const { app, lines } = makeApp({ json: true });

    const res = await request(app).get('/boom');
    expect(res.status).toBe(500);

    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]!);
    expect(parsed.level).toBe('error');
    expect(parsed.res.status).toBe(500);
    expect(typeof parsed.responseTime).toBe('number');
  });

  it('logs exactly once per request and also on client abort', async () => {
    const lines: string[] = [];
    let reached = false;
    const app = express();
    app.use(requestLogger({ json: true, logHealth: true, write: (line) => lines.push(line) }));
    app.get('/ping', (_req, res) => res.json({ ok: true }));
    app.get('/hang', () => {
      reached = true; // never responds
    });

    const server = app.listen(0);
    const port = (server.address() as AddressInfo).port;

    try {
      // Normal request: exactly one line (pino-http must not log on both
      // 'finish' and 'close').
      await new Promise<void>((resolve, reject) => {
        http
          .get(`http://127.0.0.1:${port}/ping`, (res) => {
            res.resume();
            res.on('end', resolve);
          })
          .on('error', reject);
      });
      expect(lines).toHaveLength(1);
      expect(JSON.parse(lines[0]!).req.url).toBe('/ping');

      // Aborted request: 'close' without 'finish' must still be logged. The
      // client socket may be reused (keep-alive), so do not wait for a
      // 'connect' event — wait until the route ran, then destroy the request.
      const abortReq = http.request(`http://127.0.0.1:${port}/hang`, () => {});
      abortReq.on('error', () => {});
      abortReq.end();
      await waitFor(() => reached);
      abortReq.destroy();
      await waitFor(() => lines.length === 2);
      expect(JSON.parse(lines[1]!).req.url).toBe('/hang');
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  it('writes to stdout by default and reads REQUEST_LOG_HEALTH from the environment', async () => {
    const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const saved = process.env.REQUEST_LOG_HEALTH;
    // The factory reads REQUEST_LOG_HEALTH at construction time, so each
    // scenario builds its own app after setting the variable.
    const buildApp = () => {
      const app = express();
      // Defaults: NODE_ENV !== 'production' here, so the human-readable branch
      // writes through the default stdout sink.
      app.use(requestLogger({ json: false }));
      app.get('/api/health', (_req, res) => res.json({ ok: true }));
      app.get('/ping', (_req, res) => res.json({ ok: true }));
      return app;
    };
    try {
      delete process.env.REQUEST_LOG_HEALTH;
      const quietApp = buildApp();
      await request(quietApp).get('/api/health');
      expect(writeSpy).not.toHaveBeenCalled();

      await request(quietApp).get('/ping');
      expect(writeSpy).toHaveBeenCalledTimes(1);
      expect(writeSpy.mock.calls[0]![0]).toMatch(/^GET \/ping 200 \d+ms\n$/);

      process.env.REQUEST_LOG_HEALTH = 'true';
      const loudApp = buildApp();
      await request(loudApp).get('/api/health');
      expect(writeSpy).toHaveBeenCalledTimes(2);
      expect(writeSpy.mock.calls[1]![0]).toMatch(/^GET \/api\/health 200 \d+ms\n$/);
    } finally {
      if (saved === undefined) delete process.env.REQUEST_LOG_HEALTH;
      else process.env.REQUEST_LOG_HEALTH = saved;
      writeSpy.mockRestore();
    }
  });
});
