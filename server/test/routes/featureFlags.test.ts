import { afterAll, beforeEach, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import crypto from 'node:crypto';
import prisma from '../../lib/prisma.js';
import featureFlagsRouter from '../../routes/featureFlags.js';
import { invalidateFlagCache } from '../../services/featureFlags.js';

function createApp() {
  const app = express();
  app.use('/api/feature-flags', featureFlagsRouter);
  return app;
}

// Unique name: the shared test database has suites that toggle the real
// `feedback`/`auctions` rows, so the third row gets its own name.
const SECRET = `secret-${crypto.randomUUID()}`;

beforeEach(() => {
  invalidateFlagCache();
});

afterAll(async () => {
  await prisma.featureFlag.deleteMany({ where: { name: SECRET } });
  await prisma.$disconnect();
});

it('returns only the fixed public shape and never other flag rows', async () => {
  await prisma.featureFlag.upsert({
    where: { name: 'auctions' },
    update: { is_enabled: true },
    create: { name: 'auctions', is_enabled: true },
  });
  await prisma.featureFlag.upsert({
    where: { name: 'feedback' },
    update: { is_enabled: false },
    create: { name: 'feedback', is_enabled: false },
  });
  await prisma.featureFlag.upsert({
    where: { name: 'seasonal-themes' },
    update: { is_enabled: true },
    create: { name: 'seasonal-themes', is_enabled: true },
  });
  await prisma.featureFlag.upsert({
    where: { name: SECRET },
    update: { is_enabled: true },
    create: { name: SECRET, is_enabled: true },
  });
  invalidateFlagCache();

  const res = await request(createApp()).get('/api/feature-flags');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({
    auctions: true,
    'event-total': false,
    feedback: false,
    'seasonal-themes': true,
  });
  // only catalogued flags are served; unknown rows stay private
  expect(res.body).not.toHaveProperty(SECRET);
});

it('always answers with every public key as a boolean, false when the rows are missing', async () => {
  await prisma.featureFlag.deleteMany({
    where: { name: { in: ['auctions', 'event-total', 'feedback', 'seasonal-themes'] } },
  });
  invalidateFlagCache();

  const res = await request(createApp()).get('/api/feature-flags');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({
    auctions: false,
    'event-total': false,
    feedback: false,
    'seasonal-themes': false,
  });
});
