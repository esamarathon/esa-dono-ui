import { describe, expect, it } from 'vitest';
import {
  FEED_SCOPE,
  METRICS_SCOPE,
  SERVICE_TOKEN_SCOPES,
  isServiceTokenScope,
} from './serviceToken.js';

describe('Service token scopes', () => {
  it('names every scope <surface>:<resource> and keeps surfaces disjoint', () => {
    for (const scope of SERVICE_TOKEN_SCOPES) {
      expect(scope).toMatch(/^(admin|moderator|feed|metrics):[a-z-]+$/);
    }
  });

  it('has no duplicates and no wildcard', () => {
    expect(new Set(SERVICE_TOKEN_SCOPES).size).toBe(SERVICE_TOKEN_SCOPES.length);
    for (const scope of SERVICE_TOKEN_SCOPES) {
      expect(scope).not.toContain('*');
    }
  });

  it('recognizes only listed scopes', () => {
    expect(isServiceTokenScope(FEED_SCOPE)).toBe(true);
    expect(isServiceTokenScope(METRICS_SCOPE)).toBe(true);
    expect(isServiceTokenScope('admin:tokens')).toBe(false);
    expect(isServiceTokenScope('donations:read')).toBe(false);
    expect(isServiceTokenScope(undefined)).toBe(false);
    expect(isServiceTokenScope(42)).toBe(false);
  });
});
