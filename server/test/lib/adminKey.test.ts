import { describe, expect, it } from 'vitest';
import { assertStaffKeys } from '../../lib/adminKey.js';

describe('assertStaffKeys', () => {
  it.each(['ADMIN_API_KEY', 'MODERATOR_API_KEY'])('refuses the placeholder %s', (name) => {
    expect(() => assertStaffKeys({ NODE_ENV: 'production', [name]: 'change-me' })).toThrow(name);
  });

  it('starts with a real key, and with the placeholder outside production', () => {
    expect(() => assertStaffKeys({ NODE_ENV: 'production', ADMIN_API_KEY: 'x9' })).not.toThrow();
    expect(() => assertStaffKeys({ ADMIN_API_KEY: 'change-me' })).not.toThrow();
  });
});
