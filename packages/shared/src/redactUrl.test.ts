import { describe, expect, it } from 'vitest';
import { REDACTED, redactUrl } from './redactUrl.js';

describe('redactUrl pledge tokens', () => {
  it.each([
    ['/api/pledge/tok123', `/api/pledge/${REDACTED}`],
    ['/API/Pledge/tok123/cancel', `/API/Pledge/${REDACTED}/cancel`],
    ['/pledge/tok123?cancelled=1', `/pledge/${REDACTED}?cancelled=1`],
    [
      'https://donate.example.com/pledge/tok123?token=a',
      `https://donate.example.com/pledge/${REDACTED}?token=${REDACTED}`,
    ],
  ])('masks %s', (url, expected) => expect(redactUrl(url)).toBe(expected));

  it.each([
    '/api/pledge',
    '/api/pledge/default-target/channel-1',
    '/api/admin/pledges/p1/check-stripe',
    'HTTP GET',
  ])('leaves %s unchanged', (url) => expect(redactUrl(url)).toBe(url));
});
