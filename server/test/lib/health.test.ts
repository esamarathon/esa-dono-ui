import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { queryRaw } = vi.hoisted(() => ({ queryRaw: vi.fn() }));
vi.mock('../../lib/prisma.js', () => ({ default: { $queryRaw: queryRaw } }));

describe('databaseIsUp', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    queryRaw.mockReset().mockResolvedValue([]);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shares one query between calls, then checks again', async () => {
    const { databaseIsUp } = await import('../../lib/health.js');
    expect(await Promise.all([databaseIsUp(), databaseIsUp()])).toEqual([true, true]);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5_000);
    await databaseIsUp();
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  it('reports a failure as false and keeps the reason in the log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    queryRaw.mockRejectedValue(new Error('db host unreachable'));
    const { databaseIsUp } = await import('../../lib/health.js');
    expect(await databaseIsUp()).toBe(false);
    expect(log).toHaveBeenCalledTimes(1);
  });
});
