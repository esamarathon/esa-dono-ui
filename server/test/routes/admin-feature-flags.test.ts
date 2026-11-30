import { afterAll, beforeAll, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import crypto from 'node:crypto';
import prisma from '../../lib/prisma.js';
import adminRouter from '../../routes/admin.js';
import featureFlagsRouter from '../../routes/featureFlags.js';

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRouter);
  app.use('/api/feature-flags', featureFlagsRouter);
  return app;
}

const AUTH = { Authorization: 'Bearer key_admin_test-admin-key' };
// Unique name: the shared test database has suites that toggle the real
// `feedback`/`auctions` rows.
const UNKNOWN = `no-such-flag-${crypto.randomUUID()}`;

beforeAll(() => {
  process.env.ADMIN_API_KEY = 'test-admin-key';
});

afterAll(async () => {
  await prisma.featureFlag.deleteMany({ where: { name: UNKNOWN } });
  await prisma.$disconnect();
});

it('PATCH toggles a flag and GET /api/feature-flags reflects it immediately', async () => {
  await prisma.featureFlag.upsert({
    where: { name: 'auctions' },
    update: {},
    create: { name: 'auctions', is_enabled: false },
  });

  const patched = await request(createApp())
    .patch('/api/admin/feature-flags/auctions')
    .set(AUTH)
    .send({ enabled: true });
  expect(patched.status).toBe(200);
  expect(patched.body.is_enabled).toBe(true);

  const publicFlags = await request(createApp()).get('/api/feature-flags');
  expect(publicFlags.body.auctions).toBe(true);
});

it('rejects a non-boolean enabled with 400', async () => {
  for (const body of [{ enabled: 'true' }, { enabled: 1 }, {}]) {
    const res = await request(createApp())
      .patch('/api/admin/feature-flags/auctions')
      .set(AUTH)
      .send(body);
    expect(res.status).toBe(400);
  }
});

it('returns 404 for an unknown flag name', async () => {
  const res = await request(createApp())
    .patch(`/api/admin/feature-flags/${UNKNOWN}`)
    .set(AUTH)
    .send({ enabled: true });
  expect(res.status).toBe(404);
});

it('returns 401 without an admin credential', async () => {
  const res = await request(createApp()).patch('/api/admin/feature-flags/auctions').send({});
  expect(res.status).toBe(401);
});

it('the removed create/read-one/delete routes return 404', async () => {
  const app = createApp();
  expect(
    (await request(app).post('/api/admin/feature-flags').set(AUTH).send({ name: UNKNOWN })).status,
  ).toBe(404);
  expect((await request(app).get(`/api/admin/feature-flags/${UNKNOWN}`).set(AUTH)).status).toBe(
    404,
  );
  expect((await request(app).delete(`/api/admin/feature-flags/${UNKNOWN}`).set(AUTH)).status).toBe(
    404,
  );
});
