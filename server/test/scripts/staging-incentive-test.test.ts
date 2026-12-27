import { expect, it } from 'vitest';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const script = new URL('../../../staging/incentive-test.py', import.meta.url);

type FetchStub = (url: string, init?: Record<string, unknown>) => Promise<{ status: number }>;

// #533: the tag logic runs as embedded JS (`node -e` in the overlay container),
// so lift `ensureTag` out of the probe — the way scripts/check-e2e-callers.py
// lifts the e2e-harness functions — and drive it with a stubbed fetch.
async function loadEnsureTag(
  fetchStub: FetchStub,
): Promise<(key: string, tag: string) => Promise<void>> {
  const python = await readFile(script, 'utf8');
  const probe = /probe = r'''([\s\S]*?)'''/.exec(python)?.[1] ?? '';
  const start = probe.indexOf('async function ensureTag(');
  const end = probe.indexOf('\n}', start);
  const source = probe.slice(start, end + 2);
  expect(source, 'the probe must define ensureTag').toMatch(
    /^async function ensureTag\([\s\S]*\n\}$/,
  );
  const factory = new Function('assert', 'fetch', `${source}\nreturn ensureTag;`) as (
    strictAssert: typeof assert,
    fetch: FetchStub,
  ) => (key: string, tag: string) => Promise<void>;
  return factory(assert, fetchStub);
}

it('creates the tag only when the read answers 404', async () => {
  const replies = [404, 201];
  const calls: { url: string; init?: Record<string, unknown> }[] = [];
  const ensureTag = await loadEnsureTag(async (url, init) => {
    calls.push({ url, init });
    return { status: replies[calls.length - 1]! };
  });
  await ensureTag('key_admin_1', 'staging-incentive-list-demo');
  expect(calls.map((call) => call.url)).toEqual([
    'http://kollekt-api:8080/Tag/staging-incentive-list-demo',
    'http://kollekt-api:8080/Tag',
  ]);
  expect(calls[1]!.init?.method).toBe('POST');
  expect(JSON.parse(String(calls[1]!.init?.body))).toEqual({
    slug: 'staging-incentive-list-demo',
    name: 'Staging incentive list demo',
  });
});

it('sends no create request when the tag is already present', async () => {
  const calls: string[] = [];
  const ensureTag = await loadEnsureTag(async (url) => {
    calls.push(url);
    return { status: 200 };
  });
  await ensureTag('key_admin_1', 'staging-incentive-list-demo');
  expect(calls).toEqual(['http://kollekt-api:8080/Tag/staging-incentive-list-demo']);
});

it('accepts a create that loses the race to an overlapping run', async () => {
  const replies = [404, 409];
  let calls = 0;
  const ensureTag = await loadEnsureTag(async () => ({ status: replies[calls++]! }));
  await expect(ensureTag('key_admin_1', 'staging-incentive-list-demo')).resolves.toBeUndefined();
});

it('fails on an unexpected read status and sends no create request', async () => {
  const calls: string[] = [];
  const ensureTag = await loadEnsureTag(async (url) => {
    calls.push(url);
    return { status: 500 };
  });
  await expect(ensureTag('key_admin_1', 'staging-incentive-list-demo')).rejects.toThrow(
    /Tag read HTTP 500/,
  );
  expect(calls).toEqual(['http://kollekt-api:8080/Tag/staging-incentive-list-demo']);
});
