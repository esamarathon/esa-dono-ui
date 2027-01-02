import type { NextFunction, Request, Response } from 'express';
import { readLinkCookie, readSessionCookie } from '../lib/session.js';
import { appBaseUrl } from '../services/oauth.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/**
 * CSRF guard for cookie-authenticated changes (ADR 0004). SameSite=Lax still
 * sends the cookie from a sibling subdomain, so the Origin must be this site:
 * the host of APP_BASE_URL, or the host the request was sent to. Browsers always
 * send Origin on these methods; a request without one is not from a browser.
 */
export function sameOrigin(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  if (SAFE_METHODS.has(req.method) || origin === undefined) return next();
  if (!readSessionCookie(req) && !readLinkCookie(req)) return next();
  const host = hostnameOf(origin);
  if (
    host &&
    (host === hostnameOf(appBaseUrl()) || host === hostnameOf(`http://${req.headers.host}`))
  )
    return next();
  res.status(403).json({ error: 'This request must come from the donation site' });
}
