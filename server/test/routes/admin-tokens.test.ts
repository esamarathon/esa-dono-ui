import { afterAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { Donor } from '@prisma/client';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import adminRouter from '../../routes/admin.js';
import { createServiceToken } from '../../lib/serviceTokens.js';

/**
 * `/api/admin/tokens` (#561, ADR-0016): create, list, revoke and rotate Service
 * tokens. The secret is disclosed exactly twice per token — at create and at
 * rotate — and never by list. Token management takes no Scope: a Service token
 * cannot reach these routes at all (ADR-0016 Decision 4).
 */

const prisma = createDatabaseClient();
const AUTH = { Authorization: 'Bearer key_admin_test-admin-key' };
const app = express();
app.use(express.json());
app.use('/api/admin', adminRouter);

const tokenIds: string[] = [];
let donor: Donor;

async function createToken(body: Record<string, unknown>) {
  const response = await request(app).post('/api/admin/tokens').set(AUTH).send(body);
  if (response.status === 201) tokenIds.push(response.body.id);
  return response;
}

afterAll(async () => {
  await prisma.serviceToken.deleteMany({ where: { id: { in: tokenIds } } });
  if (donor) await prisma.donor.delete({ where: { id: donor.id } });
  await prisma.$disconnect();
});

describe('POST /api/admin/tokens', () => {
  it('discloses the wire credential once and stores metadata', async () => {
    const created = await createToken({
      name: 'at-create-1',
      scopes: ['admin:donations'],
    });
    expect(created.status).toBe(201);
    expect(created.body.secret).toMatch(new RegExp(`^svc_${created.body.id}_[0-9a-f]{64}$`));
    expect(created.body).toMatchObject({
      name: 'at-create-1',
      scopes: ['admin:donations'],
      created_by: 'admin',
      expires_at: null,
      revoked_at: null,
    });
    // The list projection never carries the secret or the hash.
    const list = await request(app).get('/api/admin/tokens').set(AUTH);
    expect(list.status).toBe(200);
    const listed = list.body.find((row: { id: string }) => row.id === created.body.id);
    expect(listed).toBeDefined();
    expect(JSON.stringify(list.body)).not.toContain(created.body.secret);
    expect(JSON.stringify(list.body)).not.toContain('token_hash');
  });

  it('validates name, scopes and expiry', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ scopes: ['admin:donations'] }, 'name is required'],
      [{ name: '   ', scopes: ['admin:donations'] }, 'name is required'],
      [{ name: 'at-bad-1' }, 'scopes must be a non-empty array of scopes'],
      [{ name: 'at-bad-2', scopes: [] }, 'scopes must be a non-empty array of scopes'],
      [
        { name: 'at-bad-3', scopes: ['admin:tokens'] },
        'scopes must be a non-empty array of scopes',
      ],
      [{ name: 'at-bad-4', scopes: ['*'] }, 'scopes must be a non-empty array of scopes'],
      [
        { name: 'at-bad-5', scopes: ['feed:read', 'feed:read'] },
        'scopes must not contain duplicates',
      ],
      [
        { name: 'at-bad-6', scopes: ['feed:read'], expires_at: 'not-a-date' },
        'expires_at must be an ISO 8601 timestamp',
      ],
      [
        {
          name: 'at-bad-7',
          scopes: ['feed:read'],
          expires_at: new Date(Date.now() - 60_000).toISOString(),
        },
        'expires_at must be in the future',
      ],
    ];
    for (const [body, error] of cases) {
      const response = await createToken(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body.error).toBe(error);
    }
  });

  it('rejects a name already in use', async () => {
    const first = await createToken({ name: 'at-dupe', scopes: ['feed:read'] });
    expect(first.status).toBe(201);
    const second = await createToken({ name: 'at-dupe', scopes: ['feed:read'] });
    expect(second.status).toBe(409);
    expect(second.body.error).toBe('name already in use');
  });

  it('records the creating admin donor as the audit label', async () => {
    donor = await prisma.donor.create({
      data: {
        email: 'st-token-admin@example.com',
        role: 'ADMIN',
        magic_token: 'st-token-admin-magic-token',
      },
    });
    const created = await request(app)
      .post('/api/admin/tokens')
      .set({ Authorization: 'Bearer st-token-admin-magic-token' })
      .send({ name: 'at-donor-create', scopes: ['admin:stats'] });
    expect(created.status).toBe(201);
    tokenIds.push(created.body.id);
    expect(created.body.created_by).toBe('st-token-admin@example.com');
  });
});

describe('rotate and revoke', () => {
  it('rotate discloses a new secret and kills the old one immediately', async () => {
    const created = await createToken({ name: 'at-rotate', scopes: ['admin:donations'] });
    expect(created.status).toBe(201);

    // The old credential works before rotation.
    const before = await request(app)
      .get('/api/admin/donations')
      .set({ Authorization: `Bearer ${created.body.secret}` });
    expect(before.status).toBe(200);

    const rotated = await request(app)
      .post(`/api/admin/tokens/${created.body.id}/rotate`)
      .set(AUTH);
    expect(rotated.status).toBe(200);
    expect(rotated.body.secret).not.toBe(created.body.secret);
    expect(rotated.body.secret).toMatch(new RegExp(`^svc_${created.body.id}_[0-9a-f]{64}$`));
    // Scopes are immutable: rotation changes the secret only.
    expect(rotated.body.scopes).toEqual(['admin:donations']);

    const withOld = await request(app)
      .get('/api/admin/donations')
      .set({ Authorization: `Bearer ${created.body.secret}` });
    expect(withOld.status).toBe(401);
    expect(withOld.body).toEqual({ error: 'Invalid token' });

    const withNew = await request(app)
      .get('/api/admin/donations')
      .set({ Authorization: `Bearer ${rotated.body.secret}` });
    expect(withNew.status).toBe(200);
  });

  it('revoke is immediate, permanent and idempotent', async () => {
    const created = await createToken({ name: 'at-revoke', scopes: ['admin:donations'] });
    expect(created.status).toBe(201);

    const revoked = await request(app)
      .post(`/api/admin/tokens/${created.body.id}/revoke`)
      .set(AUTH);
    expect(revoked.status).toBe(200);
    expect(revoked.body.revoked_at).not.toBeNull();
    expect(revoked.body.revoked_by).toBe('admin');

    const withRevoked = await request(app)
      .get('/api/admin/donations')
      .set({ Authorization: `Bearer ${created.body.secret}` });
    expect(withRevoked.status).toBe(401);
    expect(withRevoked.body).toEqual({ error: 'Invalid token' });

    const again = await request(app).post(`/api/admin/tokens/${created.body.id}/revoke`).set(AUTH);
    expect(again.status).toBe(200);
    expect(again.body.revoked_at).toEqual(revoked.body.revoked_at);
  });

  it('refuses to rotate a revoked token', async () => {
    const created = await createToken({ name: 'at-rotate-revoked', scopes: ['feed:read'] });
    expect(created.status).toBe(201);
    await request(app).post(`/api/admin/tokens/${created.body.id}/revoke`).set(AUTH);

    const rotated = await request(app)
      .post(`/api/admin/tokens/${created.body.id}/rotate`)
      .set(AUTH);
    expect(rotated.status).toBe(409);
    expect(rotated.body.error).toBe('Cannot rotate a revoked token');
  });

  it('answers 404 for unknown ids', async () => {
    for (const path of [
      '/api/admin/tokens/no-such-id/revoke',
      '/api/admin/tokens/no-such-id/rotate',
    ]) {
      const response = await request(app).post(path).set(AUTH);
      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: 'Not found' });
    }
  });
});

describe('token management takes no Scope', () => {
  it('a Service token cannot list, create, revoke or rotate tokens', async () => {
    const token = await createServiceToken({
      name: 'at-operator-only',
      scopes: ['admin:donors'],
      expiresAt: null,
      createdBy: 'admin',
    });
    tokenIds.push(token.id);

    const listed = await request(app)
      .get('/api/admin/tokens')
      .set({ Authorization: `Bearer ${token.secret}` });
    expect(listed.status).toBe(403);
    expect(listed.body).toEqual({ error: 'Operator access required' });

    const created = await request(app)
      .post('/api/admin/tokens')
      .set({ Authorization: `Bearer ${token.secret}` })
      .send({ name: 'at-escalation', scopes: ['admin:donors'] });
    expect(created.status).toBe(403);

    for (const path of [
      `/api/admin/tokens/${token.id}/revoke`,
      `/api/admin/tokens/${token.id}/rotate`,
    ]) {
      const response = await request(app)
        .post(path)
        .set({ Authorization: `Bearer ${token.secret}` });
      expect(response.status).toBe(403);
    }
  });
});
