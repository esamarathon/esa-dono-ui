import crypto from 'crypto';
import prisma from '../lib/prisma.js';
import { sendMagicLink } from './email.js';
import { LINK_COOLDOWN_MS, SESSION_TTL_MS, TOKEN_TTL_MS } from '../config.js';

export function generateToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function tokenExpiryDate(): Date {
  return new Date(Date.now() + TOKEN_TTL_MS);
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/** Start a browser session. Returns the cookie value; only its hash is stored. */
export async function createSession(donorId: string): Promise<string> {
  const token = generateToken();
  await prisma.donorSession.deleteMany({
    where: { donor_id: donorId, expires_at: { lte: new Date() } },
  });
  await prisma.donorSession.create({
    data: {
      donor_id: donorId,
      token_hash: hashSessionToken(token),
      expires_at: new Date(Date.now() + SESSION_TTL_MS),
    },
  });
  return token;
}

/** The session behind a cookie value, with its donor; expired ones included. */
export function findSession(token: string) {
  return prisma.donorSession.findUnique({
    where: { token_hash: hashSessionToken(token) },
    include: { donor: true },
  });
}

export async function endSession(token: string): Promise<void> {
  await prisma.donorSession.deleteMany({ where: { token_hash: hashSessionToken(token) } });
}

/**
 * Rotate a donor's magic token and re-send their magic link by email. Sessions
 * stay: the request is unauthenticated, so it must not sign anyone out. A second
 * request within LINK_COOLDOWN_MS does nothing.
 *
 * Used by the public "request a new token" flow. Returns the donor's email
 * when a link was (re)issued, or null when nothing was done — i.e. no donor
 * exists for the address, the donor is frozen, or a link just went out. Callers use this to return
 * a uniform response so the endpoint cannot be used to enumerate donors.
 *
 * NOTE: this flow does NOT verify the email address — anyone can request a
 * link for any address, and the link is only usable by whoever controls the
 * inbox. Role resolution must therefore never treat a requested link as
 * verified identity (see the `email_verified` distinction for SSO).
 */
export async function requestTokenByEmail(rawEmail: string): Promise<string | null> {
  const email = rawEmail.trim().toLowerCase();
  const donor = await prisma.donor.findUnique({ where: { email } });
  if (!donor || donor.is_frozen) return null;
  const issuedAt = donor.magic_token && (donor.token_expires_at?.getTime() ?? 0) - TOKEN_TTL_MS;
  if (issuedAt && Date.now() - issuedAt < LINK_COOLDOWN_MS) return null;

  const token = generateToken();
  const expiresAt = tokenExpiryDate();
  await prisma.donor.update({
    where: { id: donor.id },
    data: { magic_token: token, token_expires_at: expiresAt },
  });

  sendMagicLink(email, token, null, 'Your sign-in link').catch((err) =>
    console.error('Email error:', err),
  );
  return email;
}
