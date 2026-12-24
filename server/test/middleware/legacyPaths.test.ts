import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express, { Router } from 'express';
import request from 'supertest';
import crypto from 'crypto';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import { legacyPathRewrite } from '../../middleware/legacyPaths.js';
import targetsRouter from '../../routes/targets.js';
import lookupRouter from '../../routes/lookup.js';

// Deprecated #510 aliases: pre-rename goal paths reach the target routes.
const prisma = createDatabaseClient();

/** Echoes the path the router saw, so a rewrite is visible without auth or data. */
function echoRouter() {
  const router = Router();
  router.use((req, res) => res.json({ method: req.method, path: req.path }));
  return router;
}

function createApp() {
  const app = express();
  app.use(express.json());
  app.use(legacyPathRewrite);
  app.use('/api/targets', targetsRouter);
  app.use('/api/lookup', lookupRouter);
  app.use('/api/admin', echoRouter());
  app.use('/api/moderator', echoRouter());
  app.use('/api/pledge', echoRouter());
  return app;
}

describe('legacy goal path aliases (#510)', () => {
  let eventId = '';
  let targetId = '';

  beforeAll(async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const event = await prisma.event.create({
      data: { name: `Legacy Paths ${suffix}`, slug: `legacy-paths-${suffix}`, is_active: true },
    });
    eventId = event.id;
    const target = await prisma.fundTarget.create({
      data: { event_id: eventId, title: `Legacy Target ${suffix}`, target_cents: 1000 },
    });
    targetId = target.id;
  });

  afterAll(async () => {
    await prisma.fundTarget.deleteMany({ where: { id: targetId } });
    await prisma.event.deleteMany({ where: { id: eventId } });
    await prisma.$disconnect();
  });

  it('serves GET /api/goals as GET /api/targets, with or without a query string', async () => {
    const canonical = await request(createApp()).get('/api/targets');
    expect(canonical.status).toBe(200);
    expect(canonical.body.some((t: { id: string }) => t.id === targetId)).toBe(true);
    for (const path of ['/api/goals', '/api/goals/', '/api/goals?x=1']) {
      const res = await request(createApp()).get(path);
      expect(res.status).toBe(200);
      expect(res.body).toEqual(canonical.body);
    }
  });

  it('resolves /api/lookup/goal/:id through the target lookup', async () => {
    const res = await request(createApp()).get(`/api/lookup/goal/${targetId}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ kind: 'target', id: targetId, event: { id: eventId } });
  });

  it('rewrites the staff and pledge paths to their target routes', async () => {
    const cases: Array<['get' | 'post' | 'put' | 'delete', string, string]> = [
      ['post', '/api/admin/goals/g1/refund', '/targets/g1/refund'],
      ['put', '/api/admin/goals/g1', '/targets/g1'],
      ['delete', '/api/moderator/goals/g1', '/targets/g1'],
      ['get', '/api/moderator/goals?event=e1', '/targets'],
      ['get', '/api/pledge/default-goal/c1', '/default-target/c1'],
    ];
    for (const [method, legacy, expected] of cases) {
      const res = await request(createApp())[method](legacy);
      expect(res.body.path, legacy).toBe(expected);
    }
  });

  it('leaves paths that only start with "goals" alone', async () => {
    expect((await request(createApp()).get('/api/goalsx')).status).toBe(404);
    const res = await request(createApp()).get('/api/admin/goalsx');
    expect(res.body.path).toBe('/goalsx');
  });
});
