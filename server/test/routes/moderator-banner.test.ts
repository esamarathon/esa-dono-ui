import { afterAll, beforeAll, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import crypto from 'crypto';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import moderatorRouter from '../../routes/moderator.js';

const prisma = createDatabaseClient();

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/moderator', moderatorRouter);
  return app;
}

async function makeDonor(role: 'MODERATOR' | 'USER') {
  const token = crypto.randomBytes(16).toString('hex');
  const donor = await prisma.donor.create({
    data: {
      email: `banner-${crypto.randomUUID()}@example.com`,
      role,
      magic_token: token,
      token_expires_at: new Date(Date.now() + 60_000),
    },
  });
  return { donor, token };
}

beforeAll(() => {
  process.env.MODERATOR_API_KEY = 'test-moderator-key';
});

afterAll(async () => {
  delete process.env.MODERATOR_API_KEY;
  await prisma.broadcast.deleteMany();
  await prisma.$disconnect();
});

it('the moderator key can read, set and clear the banner (updated_by: moderator)', async () => {
  const auth = { Authorization: 'Bearer key_mod_test-moderator-key' };

  const set = await request(createApp()).put('/api/moderator/banner').set(auth).send({
    message: 'stream starts at noon',
    level: 'WARNING',
  });
  expect(set.status).toBe(200);
  expect(set.body).toMatchObject({
    message: 'stream starts at noon',
    level: 'WARNING',
    is_active: true,
    updated_by: 'moderator',
  });

  const read = await request(createApp()).get('/api/moderator/banner').set(auth);
  expect(read.status).toBe(200);
  expect(read.body).toMatchObject({ message: 'stream starts at noon', updated_by: 'moderator' });

  const clear = await request(createApp()).delete('/api/moderator/banner').set(auth);
  expect(clear.status).toBe(200);
  const after = await request(createApp()).get('/api/moderator/banner').set(auth);
  // Soft clear (#98): the message stays for re-posting, attribution updates.
  expect(after.body).toMatchObject({
    message: 'stream starts at noon',
    is_active: false,
    updated_by: 'moderator',
  });
});

it('the admin key writes with updated_by: admin', async () => {
  const auth = { Authorization: 'Bearer key_admin_test-admin-key' };

  const set = await request(createApp())
    .put('/api/moderator/banner')
    .set(auth)
    .send({ message: 'from the admin key' });
  expect(set.status).toBe(200);
  expect(set.body.updated_by).toBe('admin');
});

it('a MODERATOR-role donor writes with an opaque id, never their email, as updated_by (#354)', async () => {
  const { donor, token } = await makeDonor('MODERATOR');

  const set = await request(createApp())
    .put('/api/moderator/banner')
    .set('Authorization', `Bearer ${token}`)
    .send({ message: 'from a moderator donor' });
  expect(set.status).toBe(200);
  expect(set.body.updated_by).toBe(`moderator:${donor.id.slice(0, 8)}`);
  expect(JSON.stringify(set.body)).not.toContain(donor.email);

  const read = await request(createApp())
    .get('/api/moderator/banner')
    .set('Authorization', `Bearer ${token}`);
  expect(JSON.stringify(read.body)).not.toContain(donor.email);

  await prisma.donor.delete({ where: { id: donor.id } });
});

it('rejects a USER-role donor with 403 and no credential with 401', async () => {
  const { donor, token } = await makeDonor('USER');

  const user = await request(createApp())
    .put('/api/moderator/banner')
    .set('Authorization', `Bearer ${token}`)
    .send({ message: 'nope' });
  expect(user.status).toBe(403);

  const anon = await request(createApp()).put('/api/moderator/banner').send({ message: 'nope' });
  expect(anon.status).toBe(401);

  await prisma.donor.delete({ where: { id: donor.id } });
});

it('rejects an empty message and an unknown level with 400', async () => {
  const auth = { Authorization: 'Bearer key_mod_test-moderator-key' };

  const empty = await request(createApp())
    .put('/api/moderator/banner')
    .set(auth)
    .send({ message: '   ' });
  expect(empty.status).toBe(400);

  const level = await request(createApp())
    .put('/api/moderator/banner')
    .set(auth)
    .send({ message: 'fine', level: 'URGENT' });
  expect(level.status).toBe(400);
  expect(level.body.error).toBe('level must be one of INFO, WARNING, CRITICAL, or null');
});

it('redacts an email stored by an earlier version from the banner read (#354)', async () => {
  await prisma.broadcast.deleteMany();
  await prisma.broadcast.create({
    data: { id: 'default', message: 'legacy', is_active: true, updated_by: 'old@example.com' },
  });
  const read = await request(createApp())
    .get('/api/moderator/banner')
    .set('Authorization', 'Bearer key_mod_test-moderator-key');
  expect(read.status).toBe(200);
  expect(read.body.updated_by).toBe('moderator');
  expect(JSON.stringify(read.body)).not.toContain('@');
});
