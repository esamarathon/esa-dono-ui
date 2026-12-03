import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readStorage, writeStorage } from '../../src/lib/storage';

describe('defensive localStorage helper', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('round-trips a value', () => {
    writeStorage('k', 'v');
    expect(localStorage.getItem('k')).toBe('v');
    expect(readStorage('k')).toBe('v');
  });

  it('reads null for an unset key', () => {
    expect(readStorage('missing')).toBeNull();
  });

  it('never throws when localStorage is broken', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readStorage('k')).toBeNull();
    expect(() => writeStorage('k', 'v')).not.toThrow();
  });
});
