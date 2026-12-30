import { describe, it, expect, vi, beforeEach } from 'vitest';

const post = vi.hoisted(() => vi.fn());
vi.mock('../../src/api/client', () => ({ default: { post } }));

import {
  extractToken,
  isSessionActive,
  startSession,
  endSession,
  noteSessionEstablished,
  clearSessionMarker,
} from '../../src/utils/authToken';

describe('authToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('extractToken parses a full URL and a bare token', () => {
    expect(extractToken('https://x/wallet?token=abc')).toBe('abc');
    expect(extractToken('abc')).toBe('abc');
    expect(extractToken('')).toBe('');
    expect(extractToken(null)).toBe('');
  });

  it('isSessionActive reads the marker', () => {
    expect(isSessionActive()).toBe(false);
    localStorage.setItem('donor_session_active', '1');
    expect(isSessionActive()).toBe(true);
  });

  it('startSession posts and marks active', async () => {
    post.mockResolvedValue({});
    await startSession('tok');
    expect(post).toHaveBeenCalledWith('/auth/session', { token: 'tok' });
    expect(localStorage.getItem('donor_session_active')).toBe('1');
  });

  it('endSession posts logout and marks inactive', async () => {
    localStorage.setItem('donor_session_active', '1');
    post.mockResolvedValue({});
    await endSession();
    expect(post).toHaveBeenCalledWith('/auth/session/logout');
    expect(localStorage.getItem('donor_session_active')).toBeNull();
  });

  it('endSession clears the staff keys and the donation draft', async () => {
    for (const key of ['donor_session_active', 'admin_key', 'moderator_key', 'donation_draft_v1'])
      localStorage.setItem(key, 'x');
    localStorage.setItem('theme', 'dark');
    post.mockResolvedValue({});
    await endSession();
    expect(Object.keys(localStorage)).toEqual(['theme']);
  });

  it('endSession keeps the marker when the server did not end the session', async () => {
    localStorage.setItem('donor_session_active', '1');
    localStorage.setItem('admin_key', 'secret');
    post.mockRejectedValue(new Error('boom'));
    await expect(endSession()).rejects.toThrow('boom');
    expect(localStorage.getItem('donor_session_active')).toBe('1');
    // The key is only stored here, so removing it needs no server.
    expect(localStorage.getItem('admin_key')).toBeNull();
  });

  it('endSession succeeds offline when only a staff key was stored', async () => {
    localStorage.setItem('moderator_key', 'secret');
    post.mockRejectedValue(new Error('boom'));
    await endSession();
    expect(localStorage.getItem('moderator_key')).toBeNull();
  });

  it('noteSessionEstablished and clearSessionMarker toggle the marker', () => {
    noteSessionEstablished();
    expect(localStorage.getItem('donor_session_active')).toBe('1');
    clearSessionMarker();
    expect(localStorage.getItem('donor_session_active')).toBeNull();
  });
});
