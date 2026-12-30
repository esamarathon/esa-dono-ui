import type { Request, Response } from 'express';
import { LINK_CONFIRM_TTL_MS, SESSION_TTL_MS } from '../config.js';

/**
 * Browser session transport (ADR 0004).
 *
 * The session token is carried in an httpOnly, SameSite=Lax cookie instead of a
 * JS-readable store, so an XSS payload cannot read or exfiltrate it. It is random
 * and separate from the emailed magic token; `DonorSession` stores its hash.
 *
 * Opening an emailed link does not sign in by itself: the link's token waits in
 * the short-lived `dono_link` cookie until the donor confirms the account.
 *
 * CSRF: SameSite=Lax keeps the cookies off cross-site subrequests, and
 * middleware/sameOrigin.ts rejects changes sent by other origins of the same
 * site. No GET endpoint changes donor data.
 */

export const SESSION_COOKIE = 'dono_session';
export const LINK_COOKIE = 'dono_link';

/** Secure cookies in production / behind TLS; relaxed for local http dev. */
function secureCookies(): boolean {
  return (
    process.env.NODE_ENV === 'production' || (process.env.APP_BASE_URL || '').startsWith('https://')
  );
}

function serializeCookie(
  name: string,
  value: string,
  opts: { maxAgeMs?: number; expires?: Date } = {},
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (secureCookies()) parts.push('Secure');
  if (opts.expires) parts.push(`Expires=${opts.expires.toUTCString()}`);
  else if (opts.maxAgeMs != null) parts.push(`Max-Age=${Math.floor(opts.maxAgeMs / 1000)}`);
  return parts.join('; ');
}

function appendSetCookie(res: Response, cookie: string): void {
  const prev = res.getHeader('Set-Cookie');
  if (!prev) res.setHeader('Set-Cookie', cookie);
  else if (Array.isArray(prev)) res.setHeader('Set-Cookie', [...prev, cookie]);
  else res.setHeader('Set-Cookie', [String(prev), cookie]);
}

/** Set the session cookie to a token from `createSession`. */
export function setSessionCookie(res: Response, token: string): void {
  appendSetCookie(res, serializeCookie(SESSION_COOKIE, token, { maxAgeMs: SESSION_TTL_MS }));
}

/** Clear the session cookie (logout). */
export function clearSessionCookie(res: Response): void {
  appendSetCookie(res, serializeCookie(SESSION_COOKIE, '', { expires: new Date(0) }));
}

/** Hold an opened link's magic token until the donor confirms the account. */
export function setLinkCookie(res: Response, token: string): void {
  appendSetCookie(res, serializeCookie(LINK_COOKIE, token, { maxAgeMs: LINK_CONFIRM_TTL_MS }));
}

export function clearLinkCookie(res: Response): void {
  appendSetCookie(res, serializeCookie(LINK_COOKIE, '', { expires: new Date(0) }));
}

/** Read the raw session cookie from the request. */
export function readSessionCookie(req: Request): string | undefined {
  return readCookie(req, SESSION_COOKIE);
}

/** Read the magic token of an opened, unconfirmed link. */
export function readLinkCookie(req: Request): string | undefined {
  return readCookie(req, LINK_COOKIE);
}

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers?.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim()) || undefined;
    }
  }
  return undefined;
}
