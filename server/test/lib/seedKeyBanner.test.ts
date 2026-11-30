import { expect, it } from 'vitest';
import { shouldWriteKeyBanner } from '../../lib/seedKeyBanner.js';

// #92: true only when SEED_KEY_BANNER is exactly "true" and the seed does not
// run as production. Everything else keeps the raw keys out of the public
// banner (they are still printed to the console).
it.each([
  { env: { SEED_KEY_BANNER: 'true', NODE_ENV: 'development' }, expected: true },
  { env: { SEED_KEY_BANNER: 'true', NODE_ENV: 'test' }, expected: true },
  { env: { SEED_KEY_BANNER: 'true' }, expected: true },
  { env: { SEED_KEY_BANNER: 'true', NODE_ENV: 'production' }, expected: false },
  { env: { SEED_KEY_BANNER: 'false', NODE_ENV: 'development' }, expected: false },
  { env: { SEED_KEY_BANNER: 'TRUE', NODE_ENV: 'development' }, expected: false },
  { env: { SEED_KEY_BANNER: '', NODE_ENV: 'development' }, expected: false },
  { env: { NODE_ENV: 'development' }, expected: false },
  { env: {}, expected: false },
])('shouldWriteKeyBanner($env) is $expected', ({ env, expected }) => {
  expect(shouldWriteKeyBanner(env)).toBe(expected);
});
