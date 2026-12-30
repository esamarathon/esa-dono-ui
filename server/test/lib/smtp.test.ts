import { describe, expect, it } from 'vitest';
import { smtpTls } from '../../lib/smtp.js';

describe('smtpTls', () => {
  it.each([
    ['STARTTLS is required by default', false, {}, true],
    ['implicit TLS needs no STARTTLS', true, {}, false],
    ['a local relay can opt out', false, { SMTP_ALLOW_PLAINTEXT: 'true' }, false],
  ])('%s', (_name, secure, env, requireTLS) => {
    expect(smtpTls(secure, env)).toEqual({ secure, requireTLS });
  });
});
