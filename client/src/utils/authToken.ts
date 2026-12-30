import client from '../api/client';

/**
 * Donor auth is held in an httpOnly session cookie the browser sends
 * automatically (ADR 0004). JS can neither read nor set the credential, so an
 * XSS payload cannot steal it. We keep a non-secret "session active" marker in
 * localStorage purely for UI state (which nav links to show); it carries no
 * credential value.
 */

const SESSION_FLAG = 'donor_session_active';

/** localStorage slots of the operational keys (hooks/useKeyGate.ts). */
export const ADMIN_KEY_SLOT = 'admin_key';
export const MODERATOR_KEY_SLOT = 'moderator_key';

/** localStorage slot of the browser's donation draft (DraftPledgeContext). */
export const DRAFT_SLOT = 'donation_draft_v1';

/** Shown when `endSession` rejects. */
export const LOGOUT_FAILED = 'Could not log out. You are still logged in. Try again.';

/** Extract a magic token from a pasted full magic link or a bare token value. */
export function extractToken(input: string | null | undefined): string {
  const value = (input || '').trim();
  if (!value) return '';

  try {
    const url = new URL(value);
    return url.searchParams.get('token') || value;
  } catch {
    return value;
  }
}

export function isSessionActive(): boolean {
  return localStorage.getItem(SESSION_FLAG) === '1';
}

/** True when an operational key is stored, with or without a donor session. */
export function hasStaffKey(): boolean {
  return [ADMIN_KEY_SLOT, MODERATOR_KEY_SLOT].some((slot) => localStorage.getItem(slot));
}

function markSessionActive(): void {
  localStorage.setItem(SESSION_FLAG, '1');
  window.dispatchEvent(new Event('donor-token-changed'));
}

function markSessionInactive(): void {
  localStorage.removeItem(SESSION_FLAG);
  window.dispatchEvent(new Event('donor-token-changed'));
}

/**
 * Exchange a magic token (from a pasted link) for an httpOnly session cookie.
 * On success the credential lives only in the cookie; we just flip the marker.
 */
export async function startSession(token: string): Promise<void> {
  await client.post('/auth/session', { token });
  markSessionActive();
}

/**
 * Open an emailed link's token on the server, which keeps it out of the page and
 * returns to the wallet to confirm the account (`confirmSignInLink`).
 */
export function openSignInLink(token: string): void {
  window.location.replace(`/api/auth/magic?token=${encodeURIComponent(token)}`);
}

/** Email of the opened link that waits for confirmation; null when there is none. */
export async function getSignInLinkEmail(): Promise<string | null> {
  const { data } = await client.get<{ email: string | null }>('/auth/link');
  return data.email;
}

/** Sign in with the opened link, after the donor confirmed its account. */
export async function confirmSignInLink(): Promise<void> {
  await client.post('/auth/session', {});
  markSessionActive();
}

/**
 * The one logout: staff keys, session cookie, local marker and donation draft.
 * The draft goes here because its provider is not mounted on staff pages.
 *
 * Rejects when a session was active and the server did not end it. The cookie
 * may still work then, so the marker stays and the caller must say so.
 */
export async function endSession(): Promise<void> {
  localStorage.removeItem(ADMIN_KEY_SLOT);
  localStorage.removeItem(MODERATOR_KEY_SLOT);
  try {
    await client.post('/auth/session/logout');
  } catch (err) {
    if (isSessionActive()) throw err;
  }
  localStorage.removeItem(DRAFT_SLOT);
  markSessionInactive();
}

/** Flip the local marker on when a session was established server-side (OAuth/magic-link redirect). */
export function noteSessionEstablished(): void {
  markSessionActive();
}

/** Clear only the local marker (e.g. after a 401 revealed the cookie is gone). */
export function clearSessionMarker(): void {
  markSessionInactive();
}
