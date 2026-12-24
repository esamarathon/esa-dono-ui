import crypto from 'crypto';
import type { ServiceToken, ServiceTokenScope, ServiceTokenWithSecret } from '@dono/shared';
import { isServiceTokenScope } from '@dono/shared';
import type { ServiceToken as ServiceTokenModel } from '@prisma/client';
import prisma from './prisma.js';

/**
 * Service tokens (ADR-0016, CONTEXT.md **Service token**): named, scoped,
 * revocable machine credentials. This module owns the whole lifecycle — create,
 * authenticate, rotate, revoke, touch — so no route ever handles a raw secret.
 *
 * The wire value is `svc_<id>_<secret>` (`SERVICE_TOKEN_PREFIX` + the row id +
 * a random 32-byte hex secret). Only the SHA-256 hex of the secret is stored,
 * so a lost secret is unrecoverable by design and rotation is the answer
 * (ADR-0016 Decision 1). The full wire value is disclosed exactly twice per
 * token: on create and on rotate.
 */

/** Wire prefix of a Service token: `svc_<id>_<secret>` (ADR-0016). */
export const SERVICE_TOKEN_PREFIX = 'svc_';

/** `last_used_at` is written at most this often per token (ADR-0016 Decision 8). */
const TOUCH_INTERVAL_MS = 60_000;

/**
 * An authenticated Service token, as set on `req.credential`. Scopes are the
 * parsed `<surface>:<resource>` names; a scope of one surface never grants
 * another surface's route (ADR-0016 Decision 2).
 */
export interface ServiceTokenCredential {
  kind: 'service-token';
  id: string;
  name: string;
  scopes: ServiceTokenScope[];
}

export type CreateServiceTokenInput = {
  name: string;
  scopes: ServiceTokenScope[];
  /** Null = no expiry. */
  expiresAt: Date | null;
  /** Plain audit label: the admin donor's email, or `admin` for the operational key. */
  createdBy: string;
};

export type RotateServiceTokenResult =
  { ok: true; token: ServiceTokenWithSecret } | { ok: false; reason: 'not-found' | 'revoked' };

/** SHA-256 hex over the raw secret — what `ServiceToken.token_hash` stores. */
export function hashServiceTokenSecret(secret: string): string {
  return crypto.createHash('sha256').update(secret).digest('hex');
}

/** The full wire credential `svc_<id>_<secret>`, ready for `Authorization: Bearer`. */
export function serviceTokenValue(id: string, secret: string): string {
  return `${SERVICE_TOKEN_PREFIX}${id}_${secret}`;
}

function timingSafeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * `ServiceToken.scopes` is a JSON string (SQLite has no JSON column). Unknown
 * names are dropped rather than trusted: a scope added to the stored list but
 * not to the vocabulary grants nothing.
 */
export function parseServiceTokenScopes(raw: string): ServiceTokenScope[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isServiceTokenScope) : [];
  } catch {
    return [];
  }
}

/** The safe projection: everything a response may carry, never the hash. */
export function toServiceTokenView(row: ServiceTokenModel): ServiceToken {
  return {
    id: row.id,
    name: row.name,
    scopes: parseServiceTokenScopes(row.scopes),
    expires_at: row.expires_at ? row.expires_at.toISOString() : null,
    created_by: row.created_by,
    created_at: row.created_at.toISOString(),
    last_used_at: row.last_used_at ? row.last_used_at.toISOString() : null,
    revoked_at: row.revoked_at ? row.revoked_at.toISOString() : null,
    revoked_by: row.revoked_by,
  };
}

/**
 * Verify a presented `svc_<id>_<secret>` credential. Unknown id, wrong secret,
 * a revoked token and an expired token are one outcome — `null` — so a caller
 * cannot tell them apart (they all answer 401 `Invalid token`).
 */
export async function authenticateServiceToken(cred: {
  id: string;
  secret: string;
}): Promise<ServiceTokenCredential | null> {
  if (!cred.id || !cred.secret) return null;
  const row = await prisma.serviceToken.findUnique({ where: { id: cred.id } });
  if (!row) return null;
  if (!timingSafeEqual(hashServiceTokenSecret(cred.secret), row.token_hash)) return null;
  if (row.revoked_at) return null;
  if (row.expires_at && new Date() > row.expires_at) return null;
  await touchServiceToken(row);
  return {
    kind: 'service-token',
    id: row.id,
    name: row.name,
    scopes: parseServiceTokenScopes(row.scopes),
  };
}

/** At most one `last_used_at` write per 60 s per token; never fails a request. */
export async function touchServiceToken(row: Pick<ServiceTokenModel, 'id' | 'last_used_at'>) {
  if (row.last_used_at && Date.now() - row.last_used_at.getTime() < TOUCH_INTERVAL_MS) return;
  try {
    await prisma.serviceToken.update({
      where: { id: row.id },
      data: { last_used_at: new Date() },
    });
  } catch {
    // A usage timestamp is never worth failing a read over.
  }
}

/** Newest first. Metadata only — the hash never leaves the database. */
export async function listServiceTokens(): Promise<ServiceToken[]> {
  const rows = await prisma.serviceToken.findMany({ orderBy: { created_at: 'desc' } });
  return rows.map(toServiceTokenView);
}

export async function getServiceTokenRow(id: string): Promise<ServiceTokenModel | null> {
  return prisma.serviceToken.findUnique({ where: { id } });
}

/** Name lookup for the unique-name check at create. */
export async function getServiceTokenByName(name: string): Promise<ServiceTokenModel | null> {
  return prisma.serviceToken.findUnique({ where: { name } });
}

/**
 * Revoke is immediate and permanent (ADR-0016 Decision 5); revoking an already
 * revoked token is a no-op that still answers with the current projection.
 */
export async function revokeServiceToken(
  id: string,
  revokedBy: string,
): Promise<ServiceToken | null> {
  const row = await getServiceTokenRow(id);
  if (!row) return null;
  if (row.revoked_at) return toServiceTokenView(row);
  const updated = await prisma.serviceToken.update({
    where: { id },
    data: { revoked_at: new Date(), revoked_by: revokedBy },
  });
  return toServiceTokenView(updated);
}

export async function createServiceToken(
  input: CreateServiceTokenInput,
): Promise<ServiceTokenWithSecret> {
  const secret = crypto.randomBytes(32).toString('hex');
  const row = await prisma.serviceToken.create({
    data: {
      name: input.name,
      token_hash: hashServiceTokenSecret(secret),
      scopes: JSON.stringify(input.scopes),
      expires_at: input.expiresAt,
      created_by: input.createdBy,
    },
  });
  return { ...toServiceTokenView(row), secret: serviceTokenValue(row.id, secret) };
}

/**
 * Rotation replaces the secret on the same row and invalidates the old value at
 * once (ADR-0016 Decision 1); the scope set is untouched (Decision 3).
 */
export async function rotateServiceToken(id: string): Promise<RotateServiceTokenResult> {
  const row = await getServiceTokenRow(id);
  if (!row) return { ok: false, reason: 'not-found' };
  if (row.revoked_at) return { ok: false, reason: 'revoked' };
  const secret = crypto.randomBytes(32).toString('hex');
  const updated = await prisma.serviceToken.update({
    where: { id },
    data: { token_hash: hashServiceTokenSecret(secret) },
  });
  return {
    ok: true,
    token: { ...toServiceTokenView(updated), secret: serviceTokenValue(id, secret) },
  };
}

/**
 * True when some live (unrevoked, unexpired) Service token carries `scope`.
 * Used by the standalone read surfaces to stay hidden (404) when nothing can
 * reach them at all (ADR-0016 Decision 5, issue #118).
 */
export async function serviceTokenSurfaceEnabled(scope: ServiceTokenScope): Promise<boolean> {
  const rows = await prisma.serviceToken.findMany({
    select: { scopes: true, expires_at: true, revoked_at: true },
  });
  const now = Date.now();
  return rows.some(
    (row) =>
      !row.revoked_at &&
      !(row.expires_at && row.expires_at.getTime() < now) &&
      parseServiceTokenScopes(row.scopes).includes(scope),
  );
}
