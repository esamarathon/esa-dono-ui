import { describe, it, expect, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import crypto from 'crypto';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import adminRouter from '../../routes/admin.js';
import { createSession } from '../../services/auth.js';

const prisma = createDatabaseClient();
const app = express();
app.use(express.json());
app.use('/api/admin', adminRouter);

describe('admin actions that end a donor session', () => {
  const created: string[] = [];

  afterAll(async () => {
    await prisma.donor.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  });

  it.each([
    ['revoke-token', [{}]],
    ['regenerate-token', [{}]],
    // The old session must not come back when the account is unfrozen.
    ['freeze', [{ frozen: true }, { frozen: false }]],
  ])('%s ends every session', async (action, bodies) => {
    const donor = await prisma.donor.create({
      data: { email: `s-${crypto.randomUUID()}@example.com`, role: 'ADMIN' },
    });
    created.push(donor.id);
    const cookie = `dono_session=${await createSession(donor.id)}`;
    const status = async () =>
      (await request(app).get('/api/admin/donors').set('Cookie', cookie)).status;
    expect(await status()).toBe(200);

    for (const body of bodies) {
      const res = await request(app)
        .post(`/api/admin/donors/${donor.id}/${action}`)
        .set('Authorization', 'Bearer key_admin_test-admin-key')
        .send(body);
      expect(res.status).toBe(200);
    }
    expect(await status()).toBe(401);
  });
});
