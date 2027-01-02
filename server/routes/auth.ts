import crypto from 'crypto';
import { Router, type Request, type Response } from 'express';
import { authLimit } from '../middleware/rateLimit.js';
import prisma from '../lib/prisma.js';
import { createSession, endSession, requestTokenByEmail } from '../services/auth.js';
import {
  clearLinkCookie,
  clearSessionCookie,
  readLinkCookie,
  readSessionCookie,
  setLinkCookie,
  setSessionCookie,
} from '../lib/session.js';
import { authenticateDonor } from '../middleware/donorAuth.js';
import { donorAuthOptional } from '../middleware/donorAuthOptional.js';
import {
  isOAuthProvider,
  enabledProviders,
  buildAuthorizeUrl,
  exchangeCodeForUser,
  appBaseUrl,
} from '../services/oauth.js';

const router = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STATE_COOKIE = 'oauth_state';

function getCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}

/**
 * Why a sign-in failed. The redirect carries the code, never text: the wallet
 * page owns the wording, so a crafted link cannot put a message on it.
 */
type SignInError =
  | 'link_invalid'
  | 'link_expired'
  | 'account_frozen'
  | 'attempt_expired'
  | 'cancelled'
  | 'no_email'
  | 'failed';

function redirectToWallet(res: Response, error?: SignInError): void {
  const base = `${appBaseUrl()}/wallet`;
  res.redirect(error ? `${base}?error=${error}` : base);
}

/** Replace this browser's session, if it has one, with a new one for the donor. */
async function signIn(req: Request, res: Response, donorId: string): Promise<void> {
  const previous = readSessionCookie(req);
  if (previous) await endSession(previous);
  setSessionCookie(res, await createSession(donorId));
}

const LINK_ERRORS = {
  link_invalid: 'Invalid or expired link.',
  link_expired: 'This link has expired. Request a fresh one.',
  account_frozen: 'This account is frozen.',
} as const;

/**
 * Validate a donor magic token for login. Returns the donor when the token is
 * valid, unexpired, and the account is not frozen; otherwise an error code.
 */
async function resolveLoginToken(
  token: string,
): Promise<
  { ok: true; id: string; email: string } | { ok: false; code: keyof typeof LINK_ERRORS }
> {
  const donor = await prisma.donor.findUnique({ where: { magic_token: token } });
  if (!donor) return { ok: false, code: 'link_invalid' };
  if (donor.token_expires_at && new Date() > donor.token_expires_at) {
    return { ok: false, code: 'link_expired' };
  }
  if (donor.is_frozen) return { ok: false, code: 'account_frozen' };
  return { ok: true, id: donor.id, email: donor.email };
}

/**
 * POST /api/auth/request-token
 * Body: { email }
 *
 * Rotates the donor's magic token (invalidating any prior link, but no session)
 * and emails a fresh magic link, at most one a minute per address. Responds uniformly for existing and unknown emails so the
 * endpoint cannot be used to enumerate donors. Rate-limited by IP.
 */
router.post('/request-token', authLimit, async (req: Request, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ error: 'A valid email address is required' });
  }

  try {
    await requestTokenByEmail(email);
  } catch (err) {
    console.error('request-token error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }

  res.json({ success: true });
});

/**
 * POST /api/auth/session
 * Body: { token? }
 *
 * Starts a session from a pasted magic link's token, or without one from the
 * opened link that waits in the `dono_link` cookie. Both follow a click by the
 * donor, so no link signs a browser in by itself.
 */
router.post('/session', async (req: Request, res: Response) => {
  const pasted = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  const token = pasted || readLinkCookie(req);
  if (!token) return res.status(400).json({ error: 'A token is required' });

  const result = await resolveLoginToken(token);
  if (!result.ok) return res.status(401).json({ error: LINK_ERRORS[result.code] });

  await signIn(req, res, result.id);
  clearLinkCookie(res);
  res.json({ success: true, email: result.email });
});

/**
 * GET /api/auth/link
 * The account of the opened link that waits for confirmation; `email` is null
 * when there is none or it stopped working. Always 200, like the session probe.
 */
router.get('/link', async (req: Request, res: Response) => {
  const token = readLinkCookie(req);
  const result = token ? await resolveLoginToken(token) : null;
  res.json({ email: result?.ok ? result.email : null });
});

/**
 * POST /api/auth/session/logout
 * Ends the session on the server and clears its cookie. The magic token itself is
 * not rotated (the same link can be used to sign back in); use request-token to
 * rotate it.
 */
router.post('/session/logout', async (req: Request, res: Response) => {
  const token = readSessionCookie(req);
  if (token) await endSession(token);
  clearSessionCookie(res);
  clearLinkCookie(res);
  res.json({ success: true });
});

/**
 * GET /api/auth/session
 *
 * Read-only session probe for the SPA's anonymous-tolerant login check (#135).
 * ALWAYS answers 200: "no session" is an expected outcome, not an error, so
 * anonymous page views never produce a failed request in the browser console.
 * Auth resolution reuses `donorAuthOptional` (the same cookie/Bearer token
 * lookup as `donorAuth`); a signed-in donor gets only the small identity
 * payload the UI already reads from GET /api/donor.
 */
router.get('/session', donorAuthOptional, (req: Request, res: Response) => {
  const donor = req.donor;
  if (!donor) return res.json({ authenticated: false });
  res.json({
    authenticated: true,
    donor: {
      id: donor.id,
      email: donor.email,
      role: donor.role,
      balance_remaining: donor.balance_remaining,
    },
  });
});

/**
 * GET /api/auth/magic?token=...
 * Magic-link landing target. Validates the token, keeps it in the httpOnly
 * `dono_link` cookie, and 302s to the wallet, which asks the donor to confirm the
 * account — so the token never reaches the SPA or the browser URL/history, and a
 * link someone else sent cannot silently switch the account.
 */
router.get('/magic', async (req: Request, res: Response) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  if (!token) return redirectToWallet(res, 'link_invalid');

  const result = await resolveLoginToken(token);
  if (!result.ok) return redirectToWallet(res, result.code);

  const current = await authenticateDonor(req);
  if (current && 'donor' in current && current.donor.id === result.id) {
    return redirectToWallet(res);
  }
  setLinkCookie(res, token);
  res.redirect(`${appBaseUrl()}/wallet?sign_in=1`);
});

/**
 * GET /api/auth/providers
 * Lists the OAuth providers that are configured (client id + secret present).
 * The client uses this to decide which "sign in with X" buttons to render.
 */
router.get('/providers', (_req: Request, res: Response) => {
  res.json({ providers: enabledProviders() });
});

/**
 * GET /api/auth/:provider
 * Begins an OAuth login. Redirects the browser to the provider's authorize
 * URL, stashing a CSRF `state` in an HttpOnly SameSite=Lax cookie that the
 * callback will compare against.
 */
router.get('/:provider', (req: Request, res: Response) => {
  const provider = req.params.provider;
  if (!provider || !isOAuthProvider(provider)) {
    return res.status(404).json({ error: 'Unknown sign-in provider' });
  }

  let authorizeUrl: string;
  try {
    const state = crypto.randomBytes(16).toString('hex');
    res.cookie(STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 10 * 60 * 1000,
    });
    authorizeUrl = buildAuthorizeUrl(provider, state);
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    if (status === 503) return res.status(503).json({ error: (err as Error).message });
    throw err;
  }

  res.redirect(authorizeUrl);
});

/**
 * GET /api/auth/:provider/callback
 * OAuth redirect target. Verifies `state` against the cookie, exchanges the
 * authorization code for the account's email and upserts the donor (creating an
 * empty one on first sign-in). A provider-verified email gets a session cookie.
 * An unverified one proves nothing about who owns the inbox, so it gets a
 * sign-in link by email instead of a session.
 */
router.get('/:provider/callback', async (req: Request, res: Response) => {
  const provider = req.params.provider;
  if (!provider || !isOAuthProvider(provider)) {
    return res.status(404).json({ error: 'Unknown sign-in provider' });
  }

  const cookieState = getCookie(req, STATE_COOKIE);
  res.clearCookie(STATE_COOKIE, { path: '/' });

  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const code = typeof req.query.code === 'string' ? req.query.code : '';

  if (!state || !cookieState || state !== cookieState) {
    return redirectToWallet(res, 'attempt_expired');
  }
  if (!code) {
    return redirectToWallet(res, 'cancelled');
  }

  try {
    const user = await exchangeCodeForUser(provider, code);
    const email = user.email.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) {
      return redirectToWallet(res, 'no_email');
    }

    if (!user.emailVerified) {
      await prisma.donor.upsert({ where: { email }, update: {}, create: { email } });
      await requestTokenByEmail(email);
      // A code, not text: the wallet page owns the wording.
      return res.redirect(`${appBaseUrl()}/wallet?link_sent=${provider}`);
    }

    const donor = await prisma.donor.upsert({
      where: { email },
      update: { email_verified: true },
      create: { email, email_verified: true },
    });

    if (donor.is_frozen) {
      return redirectToWallet(res, 'account_frozen');
    }

    // Set the session cookie server-side and redirect without the token in the
    // URL — it never reaches the SPA or browser history (ADR 0004).
    await signIn(req, res, donor.id);
    redirectToWallet(res);
  } catch (err) {
    console.error('OAuth callback error:', err);
    redirectToWallet(res, 'failed');
  }
});

export default router;
