import { describe, it, expect } from 'vitest';
import { parseCredential, bearerDonorToken, bearerValue } from '../../lib/authHeader.js';

function req(authorization?: string) {
  return { headers: authorization ? { authorization } : {} } as any;
}

describe('authHeader', () => {
  it('returns undefined when no Authorization header is present', () => {
    expect(bearerValue(req())).toBeUndefined();
    expect(parseCredential(req())).toBeNull();
    expect(bearerDonorToken(req())).toBeUndefined();
  });

  it('tolerates a request with no headers object', () => {
    expect(parseCredential({} as any)).toBeNull();
  });

  it('parses a bare Bearer token as a donor credential (backward compatible)', () => {
    expect(parseCredential(req('Bearer abc123'))).toEqual({ kind: 'donor', token: 'abc123' });
    expect(bearerDonorToken(req('Bearer abc123'))).toBe('abc123');
  });

  it('parses an explicit donor_ prefix', () => {
    expect(parseCredential(req('Bearer donor_abc123'))).toEqual({ kind: 'donor', token: 'abc123' });
  });

  it('parses key_admin_ and key_mod_ prefixes', () => {
    expect(parseCredential(req('Bearer key_admin_secret'))).toEqual({
      kind: 'admin-key',
      key: 'secret',
    });
    expect(parseCredential(req('Bearer key_mod_secret'))).toEqual({
      kind: 'moderator-key',
      key: 'secret',
    });
  });

  it('parses svc_<id>_<secret> as a service-token credential (ADR-0016)', () => {
    expect(parseCredential(req('Bearer svc_abc-123_deadbeef'))).toEqual({
      kind: 'service-token',
      id: 'abc-123',
      secret: 'deadbeef',
    });
    // The secret keeps its own underscores: only the first one separates.
    expect(parseCredential(req('Bearer svc_abc_with_underscores'))).toEqual({
      kind: 'service-token',
      id: 'abc',
      secret: 'with_underscores',
    });
  });

  it('never falls through to a donor lookup for a malformed svc_ credential', () => {
    // A typo'd service token must fail as itself, not be probed as a magic token.
    expect(parseCredential(req('Bearer svc_noseparator'))).toEqual({
      kind: 'service-token',
      id: '',
      secret: '',
    });
    expect(bearerDonorToken(req('Bearer svc_noseparator'))).toBeUndefined();
  });

  it('is case-insensitive on the Bearer scheme and trims whitespace', () => {
    expect(bearerValue(req('bearer   abc123'))).toBe('abc123');
  });

  it('bearerDonorToken returns undefined for a key credential', () => {
    expect(bearerDonorToken(req('Bearer key_admin_secret'))).toBeUndefined();
  });
});
