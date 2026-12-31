import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('../../src/api/featureFlags', () => ({ getFeatureFlags: vi.fn() }));

import { FeatureFlagsProvider, useFeatureFlags } from '../../src/context/FeatureFlagsContext';
import { getFeatureFlags } from '../../src/api/featureFlags';

function wrapper({ children }: { children: ReactNode }) {
  return <FeatureFlagsProvider>{children}</FeatureFlagsProvider>;
}

describe('FeatureFlagsContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps every flag disabled while the fetch is in progress', () => {
    vi.mocked(getFeatureFlags).mockReturnValue(new Promise(() => {}));

    const { result } = renderHook(() => useFeatureFlags(), { wrapper });

    expect(result.current.loading).toBe(true);
    expect(result.current.flags).toEqual({
      auctions: false,
      'auto-approve-custom-entries': false,
      'auto-poll-pick': false,
      'auto-poll-pick-with-comment': false,
      'auto-target-pick-with-comment': false,
      feedback: false,
      'seasonal-themes': false,
    });
  });

  it('keeps every flag disabled after a fetch error', async () => {
    vi.mocked(getFeatureFlags).mockRejectedValue(new Error('flags unavailable'));

    const { result } = renderHook(() => useFeatureFlags(), { wrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.flags).toEqual({
      auctions: false,
      'auto-approve-custom-entries': false,
      'auto-poll-pick': false,
      'auto-poll-pick-with-comment': false,
      'auto-target-pick-with-comment': false,
      feedback: false,
      'seasonal-themes': false,
    });
  });

  it('shows the real values after a successful fetch', async () => {
    vi.mocked(getFeatureFlags).mockResolvedValue({
      auctions: true,
      'auto-approve-custom-entries': false,
      'auto-poll-pick': false,
      'auto-poll-pick-with-comment': false,
      'auto-target-pick-with-comment': false,
      feedback: true,
      'seasonal-themes': true,
    });

    const { result } = renderHook(() => useFeatureFlags(), { wrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.flags).toEqual({
      auctions: true,
      'auto-approve-custom-entries': false,
      'auto-poll-pick': false,
      'auto-poll-pick-with-comment': false,
      'auto-target-pick-with-comment': false,
      feedback: true,
      'seasonal-themes': true,
    });
    expect(getFeatureFlags).toHaveBeenCalledTimes(1);
  });
});
