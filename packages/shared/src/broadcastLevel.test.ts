import { describe, it, expect } from 'vitest';
import { BROADCAST_LEVELS, isBroadcastLevel } from './broadcastLevel.js';

describe('isBroadcastLevel', () => {
  it('accepts every canonical level', () => {
    for (const level of BROADCAST_LEVELS) expect(isBroadcastLevel(level)).toBe(true);
  });

  it('rejects anything else', () => {
    for (const value of ['URGENT', 'info', '', null, undefined, 1, {}]) {
      expect(isBroadcastLevel(value)).toBe(false);
    }
  });
});
