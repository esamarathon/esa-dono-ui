import { afterAll, describe, expect, it } from 'vitest';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import { parseCredential } from '../../lib/authHeader.js';
import {
  authenticateServiceToken,
  createServiceToken,
  hashServiceTokenSecret,
  parseServiceTokenScopes,
  revokeServiceToken,
  rotateServiceToken,
  serviceTokenSurfaceEnabled,
  toServiceTokenView,
} from '../../lib/serviceTokens.js';

/**
 * Service tokens (ADR-0016): the lifecycle module. The wire value
 * `svc_<id>_<secret>` is disclosed once at create and once at rotate; only its
 * hash is stored, and unknown, wrong-secret, revoked and expired are one
 * indistinguishable outcome.
 */

const prisma = createDatabaseClient();
const ids: string[] = [];

/** Split a disclosed wire credential the way `parseCredential` does. */
function credentialFor(wire: string): { id: string; secret: string } {
  const cred = parseCredential({ headers: { authorization: `Bearer ${wire}` } } as never);
  if (cred?.kind !== 'service-token') throw new Error('expected a service-token credential');
  return { id: cred.id, secret: cred.secret };
}

afterAll(async () => {
  await prisma.serviceToken.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

describe('createServiceToken', () => {
  it('discloses the wire credential and stores only its hash', async () => {
    const token = await createServiceToken({
      name: 'st-create-1',
      scopes: ['feed:read', 'metrics:read'],
      expiresAt: null,
      createdBy: 'admin',
    });
    ids.push(token.id);

    const { id, secret } = credentialFor(token.secret);
    expect(id).toBe(token.id);
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(token.scopes).toEqual(['feed:read', 'metrics:read']);
    expect(token.created_by).toBe('admin');
    expect(token.revoked_at).toBeNull();

    const row = await prisma.serviceToken.findUnique({ where: { id: token.id } });
    expect(row?.token_hash).toBe(hashServiceTokenSecret(secret));
    expect(row?.token_hash).not.toContain(secret);
    // The safe projection carries neither the hash nor the secret.
    expect(JSON.stringify(toServiceTokenView(row!))).not.toContain(secret);
  });
});

describe('authenticateServiceToken', () => {
  it('accepts the disclosed credential and records last_used_at', async () => {
    const token = await createServiceToken({
      name: 'st-auth-1',
      scopes: ['feed:read'],
      expiresAt: null,
      createdBy: 'admin',
    });
    ids.push(token.id);

    const auth = await authenticateServiceToken(credentialFor(token.secret));
    expect(auth).toMatchObject({
      kind: 'service-token',
      id: token.id,
      name: 'st-auth-1',
      scopes: ['feed:read'],
    });

    const row = await prisma.serviceToken.findUnique({ where: { id: token.id } });
    expect(row?.last_used_at).not.toBeNull();
  });

  it('rejects a wrong secret and an unknown id', async () => {
    const token = await createServiceToken({
      name: 'st-auth-2',
      scopes: ['feed:read'],
      expiresAt: null,
      createdBy: 'admin',
    });
    ids.push(token.id);

    const { id } = credentialFor(token.secret);
    expect(await authenticateServiceToken({ id, secret: 'f'.repeat(64) })).toBeNull();
    expect(await authenticateServiceToken({ id: 'no-such-id', secret: 'f'.repeat(64) })).toBeNull();
    expect(await authenticateServiceToken({ id: '', secret: '' })).toBeNull();
  });

  it('treats revoked, expired and unknown as one outcome', async () => {
    const revoked = await createServiceToken({
      name: 'st-auth-revoked',
      scopes: ['feed:read'],
      expiresAt: null,
      createdBy: 'admin',
    });
    ids.push(revoked.id);
    const expired = await createServiceToken({
      name: 'st-auth-expired',
      scopes: ['feed:read'],
      expiresAt: null,
      createdBy: 'admin',
    });
    ids.push(expired.id);
    await prisma.serviceToken.update({
      where: { id: expired.id },
      data: { expires_at: new Date(Date.now() - 1000) },
    });
    await revokeServiceToken(revoked.id, 'admin');

    expect(await authenticateServiceToken(credentialFor(revoked.secret))).toBeNull();
    expect(await authenticateServiceToken(credentialFor(expired.secret))).toBeNull();
    // A token that expires in the future is still live.
    const live = await createServiceToken({
      name: 'st-auth-live',
      scopes: ['feed:read'],
      expiresAt: new Date(Date.now() + 60_000),
      createdBy: 'admin',
    });
    ids.push(live.id);
    expect(await authenticateServiceToken(credentialFor(live.secret))).not.toBeNull();
  });
});

describe('rotateServiceToken', () => {
  it('replaces the secret on the same record and kills the old value at once', async () => {
    const token = await createServiceToken({
      name: 'st-rotate-1',
      scopes: ['metrics:read'],
      expiresAt: null,
      createdBy: 'admin',
    });
    ids.push(token.id);

    const rotated = await rotateServiceToken(token.id);
    if (!rotated.ok) throw new Error('rotation failed');
    expect(rotated.token.id).toBe(token.id);
    expect(rotated.token.secret).not.toBe(token.secret);
    // Scopes are immutable: rotation changes the secret only (ADR-0016 Decision 3).
    expect(rotated.token.scopes).toEqual(['metrics:read']);

    expect(await authenticateServiceToken(credentialFor(token.secret))).toBeNull();
    expect(await authenticateServiceToken(credentialFor(rotated.token.secret))).not.toBeNull();
  });

  it('refuses to rotate a revoked token and reports unknown ids', async () => {
    const token = await createServiceToken({
      name: 'st-rotate-2',
      scopes: ['metrics:read'],
      expiresAt: null,
      createdBy: 'admin',
    });
    ids.push(token.id);
    await revokeServiceToken(token.id, 'admin');

    expect(await rotateServiceToken(token.id)).toEqual({ ok: false, reason: 'revoked' });
    expect(await rotateServiceToken('no-such-id')).toEqual({ ok: false, reason: 'not-found' });
  });
});

describe('revokeServiceToken', () => {
  it('is immediate, permanent and idempotent', async () => {
    const token = await createServiceToken({
      name: 'st-revoke-1',
      scopes: ['feed:read'],
      expiresAt: null,
      createdBy: 'someone@example.com',
    });
    ids.push(token.id);

    const revoked = await revokeServiceToken(token.id, 'rescuer@example.com');
    expect(revoked?.revoked_at).not.toBeNull();
    expect(revoked?.revoked_by).toBe('rescuer@example.com');

    const again = await revokeServiceToken(token.id, 'other@example.com');
    // Idempotent: the original revocation stands.
    expect(again?.revoked_at).toEqual(revoked!.revoked_at);
    expect(again?.revoked_by).toBe('rescuer@example.com');

    expect(await revokeServiceToken('no-such-id', 'admin')).toBeNull();
    expect(await authenticateServiceToken(credentialFor(token.secret))).toBeNull();
  });
});

describe('parseServiceTokenScopes', () => {
  it('keeps listed scopes and drops anything else', () => {
    expect(parseServiceTokenScopes('["feed:read","admin:donations"]')).toEqual([
      'feed:read',
      'admin:donations',
    ]);
    // A scope added to the stored list but not to the vocabulary grants nothing.
    expect(parseServiceTokenScopes('["feed:read","admin:tokens","*"]')).toEqual(['feed:read']);
    expect(parseServiceTokenScopes('not json')).toEqual([]);
    expect(parseServiceTokenScopes('{"feed:read":true}')).toEqual([]);
  });
});

describe('serviceTokenSurfaceEnabled', () => {
  it('is true only while a live token carries the scope', async () => {
    // A scope no other test in this file holds, so the transition is observable.
    const token = await createServiceToken({
      name: 'st-surface-1',
      scopes: ['moderator:uploads'],
      expiresAt: null,
      createdBy: 'admin',
    });
    ids.push(token.id);

    expect(await serviceTokenSurfaceEnabled('moderator:uploads')).toBe(true);
    expect(await serviceTokenSurfaceEnabled('admin:donors')).toBe(false);

    await revokeServiceToken(token.id, 'admin');
    expect(await serviceTokenSurfaceEnabled('moderator:uploads')).toBe(false);
  });
});
