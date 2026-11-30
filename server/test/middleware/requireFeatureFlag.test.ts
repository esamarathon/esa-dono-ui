import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../services/featureFlags.js', () => ({ isFeatureFlagEnabled: vi.fn() }));

import { requireFeatureFlag } from '../../middleware/requireFeatureFlag.js';
import { isFeatureFlagEnabled } from '../../services/featureFlags.js';

function createRes() {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
  return res;
}

describe('requireFeatureFlag', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls next() when the flag is enabled', async () => {
    vi.mocked(isFeatureFlagEnabled).mockResolvedValue(true);
    const next = vi.fn();

    await requireFeatureFlag('auctions')({} as never, createRes() as never, next);

    expect(next).toHaveBeenCalledWith();
  });

  it('responds 404 { error: Not found } when the flag is disabled', async () => {
    vi.mocked(isFeatureFlagEnabled).mockResolvedValue(false);
    const res = createRes();
    const next = vi.fn();

    await requireFeatureFlag('auctions')({} as never, res as never, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'Not found' });
    expect(next).not.toHaveBeenCalled();
  });

  it('forwards a flag-lookup failure to the error handler instead of hanging', async () => {
    vi.mocked(isFeatureFlagEnabled).mockRejectedValue(new Error('db down'));
    const next = vi.fn();

    await requireFeatureFlag('auctions')({} as never, createRes() as never, next);

    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});
