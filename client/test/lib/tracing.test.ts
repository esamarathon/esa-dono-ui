import { describe, expect, it } from 'vitest';
import type { ReadableSpan } from '@opentelemetry/sdk-trace-base';
import { redactUrls } from '../../src/lib/tracing';

describe('redactUrls', () => {
  it('masks tokens in the URLs of a finished span', () => {
    const attributes = {
      'url.full': 'https://donate.example.com/wallet?token=secret1',
      'http.url': 'https://donate.example.com/api/pledge/secret2/reconcile',
      'http.status_code': 200,
    };
    redactUrls.onEnd({ attributes } as unknown as ReadableSpan);
    expect(JSON.stringify(attributes)).not.toMatch(/secret/);
    expect(attributes['http.status_code']).toBe(200);
  });
});
