import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { Donor } from '@prisma/client';
import type { ServiceTokenWithSecret } from '@dono/shared';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import adminRouter from '../../routes/admin.js';
import feedRouter from '../../routes/feed.js';
import metricsRouter from '../../routes/metrics.js';
import moderatorRouter from '../../routes/moderator.js';
import { createServiceToken, revokeServiceToken } from '../../lib/serviceTokens.js';

/**
 * Scope behaviour across every surface (ADR-0016, issue #561): a Service token
 * reaches only the routes its Scopes name, the surface prefix is structural,
 * donor sessions and operational keys are unaffected, and the standalone read
 * surfaces stay hidden (404) while nothing can reach them.
 */

const prisma = createDatabaseClient();
const app = express();
app.use(express.json());
app.use('/api/metrics', metricsRouter);
app.use('/api/admin', adminRouter);
app.use('/api/moderator', moderatorRouter);
app.use('/api/feed', feedRouter);

const tokenIds: string[] = [];
let donor: Donor;
const originalFeedKey = process.env.FEED_API_KEY;
const originalMetricsKey = process.env.METRICS_API_KEY;

async function token(
  scopes: Array<
    'admin:stats' | 'admin:donations' | 'moderator:donations' | 'feed:read' | 'metrics:read'
  >,
  name: string,
  expiresAt: Date | null = null,
): Promise<ServiceTokenWithSecret> {
  const created = await createServiceToken({ name, scopes, expiresAt, createdBy: 'admin' });
  tokenIds.push(created.id);
  return created;
}

const bearer = (secret: string) => ({ Authorization: `Bearer ${secret}` });

beforeAll(() => {
  // The standalone surfaces answer for their credential alone; the tests own
  // the env for their lifetime.
  delete process.env.FEED_API_KEY;
  delete process.env.METRICS_API_KEY;
});

afterAll(async () => {
  if (originalFeedKey !== undefined) process.env.FEED_API_KEY = originalFeedKey;
  if (originalMetricsKey !== undefined) process.env.METRICS_API_KEY = originalMetricsKey;
  await prisma.serviceToken.deleteMany({ where: { id: { in: tokenIds } } });
  if (donor) await prisma.donor.delete({ where: { id: donor.id } });
  await prisma.$disconnect();
});

describe('a Service token reaches only the routes its Scopes name', () => {
  it('serves the named route and answers 403 Scope required on the others', async () => {
    const scoped = await token(['admin:stats'], 'scs-admin-stats');

    const named = await request(app).get('/api/admin/stats').set(bearer(scoped.secret));
    expect(named.status).toBe(200);

    const other = await request(app).get('/api/admin/donations').set(bearer(scoped.secret));
    expect(other.status).toBe(403);
    expect(other.body).toEqual({ error: 'Scope required', required: 'admin:donations' });

    const otherSurface = await request(app).get('/api/moderator/stats').set(bearer(scoped.secret));
    expect(otherSurface.status).toBe(403);
    expect(otherSurface.body).toEqual({ error: 'Scope required', required: 'moderator:stats' });
  });

  it('keeps the surfaces structurally apart: moderator:donations is not admin:donations', async () => {
    const moderatorOnly = await token(['moderator:donations'], 'scs-mod-donations');

    const adminSide = await request(app)
      .get('/api/admin/donations')
      .set(bearer(moderatorOnly.secret));
    expect(adminSide.status).toBe(403);
    expect(adminSide.body).toEqual({ error: 'Scope required', required: 'admin:donations' });

    const moderatorSide = await request(app)
      .get('/api/moderator/donations')
      .set(bearer(moderatorOnly.secret));
    expect(moderatorSide.status).toBe(200);
  });
});

describe('human and break-glass credentials are unchanged', () => {
  it('an ADMIN donor session needs no Scope', async () => {
    donor = await prisma.donor.create({
      data: {
        email: 'st-scope-admin@example.com',
        role: 'ADMIN',
        magic_token: 'st-scope-admin-magic-token',
      },
    });
    const auth = { Authorization: 'Bearer st-scope-admin-magic-token' };
    expect((await request(app).get('/api/admin/stats').set(auth)).status).toBe(200);
    expect((await request(app).get('/api/admin/donations').set(auth)).status).toBe(200);
    // The donor email boundary holds for a session, too: the moderator route
    // never returns donor email (server/routes/moderator.ts invariant).
    const moderatorList = await request(app).get('/api/moderator/donations').set(auth);
    expect(moderatorList.status).toBe(200);
  });

  it('the operational admin key keeps its full class permission', async () => {
    const auth = { Authorization: 'Bearer key_admin_test-admin-key' };
    expect((await request(app).get('/api/admin/stats').set(auth)).status).toBe(200);
    expect((await request(app).get('/api/admin/donations').set(auth)).status).toBe(200);
  });
});

describe('the standalone read surfaces answer for their credential alone', () => {
  it('stays hidden (404) while no credential can reach it, and 401 once one can', async () => {
    // No live Service token carries feed:read or metrics:read yet.
    expect((await request(app).get('/api/metrics')).status).toBe(404);
    expect((await request(app).get('/api/feed/donations?since=2000-01-01T00:00:00Z')).status).toBe(
      404,
    );

    const metricsToken = await token(['metrics:read'], 'scs-metrics');
    // A metrics credential exists: the metrics surface is enabled (401 for an
    // empty request), the feed is still hidden.
    expect((await request(app).get('/api/metrics')).status).toBe(401);
    expect((await request(app).get('/api/feed/donations?since=2000-01-01T00:00:00Z')).status).toBe(
      404,
    );

    const served = await request(app).get('/api/metrics').set(bearer(metricsToken.secret));
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toContain('text/plain');

    const feedToken = await token(['feed:read'], 'scs-feed');
    const feed = await request(app)
      .get('/api/feed/donations?since=2000-01-01T00:00:00Z')
      .set(bearer(feedToken.secret));
    expect(feed.status).toBe(200);

    // And each token still only has its own scope.
    const crossed = await request(app).get('/api/metrics').set(bearer(feedToken.secret));
    expect(crossed.status).toBe(403);
    expect(crossed.body).toEqual({ error: 'Scope required', required: 'metrics:read' });
  });
});

describe('every unusable Service token is one 401', () => {
  it('unknown id, wrong secret, revoked and expired share one response', async () => {
    const wrongSecret = await token(['admin:stats'], 'scs-wrong-secret');
    const revoked = await token(['admin:stats'], 'scs-revoked');
    const expired = await token(['admin:stats'], 'scs-expired', new Date(Date.now() + 60_000));
    await prisma.serviceToken.update({
      where: { id: expired.id },
      data: { expires_at: new Date(Date.now() - 1000) },
    });
    await revokeServiceToken(revoked.id, 'admin');

    const responses = await Promise.all([
      request(app)
        .get('/api/admin/stats')
        .set(bearer('svc_00000000-0000-0000-0000-000000000000_' + 'f'.repeat(64))),
      request(app)
        .get('/api/admin/stats')
        .set(bearer(`svc_${wrongSecret.id}_${'f'.repeat(64)}`)),
      request(app).get('/api/admin/stats').set(bearer(revoked.secret)),
      request(app).get('/api/admin/stats').set(bearer(expired.secret)),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(401);
    }
    const bodies = responses.map((response) => JSON.stringify(response.body));
    expect(new Set(bodies).size).toBe(1);
    expect(bodies[0]).toBe(JSON.stringify({ error: 'Invalid token' }));
  });
});
