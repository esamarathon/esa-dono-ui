import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import EventRaisedTotal from '../../src/components/EventRaisedTotal';
import { FeatureFlagsProvider } from '../../src/context/FeatureFlagsContext';

vi.mock('../../src/api/featureFlags', () => ({ getFeatureFlags: vi.fn() }));
vi.mock('../../src/api/campaign', () => ({ getEventTotal: vi.fn() }));

import { getFeatureFlags } from '../../src/api/featureFlags';
import { getEventTotal } from '../../src/api/campaign';

function flags(eventTotal: boolean) {
  return {
    auctions: false,
    'event-total': eventTotal,
    feedback: false,
    'seasonal-themes': false,
  };
}

function renderTotal() {
  return render(
    <FeatureFlagsProvider>
      <EventRaisedTotal eventSlug="esa-winter" />
    </FeatureFlagsProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('EventRaisedTotal', () => {
  it('shows nothing and never reads the total while the event-total flag is off', async () => {
    vi.mocked(getFeatureFlags).mockResolvedValue(flags(false));
    vi.mocked(getEventTotal).mockResolvedValue(123456);
    renderTotal();
    await waitFor(() => expect(getFeatureFlags).toHaveBeenCalled());
    expect(screen.queryByText(/Raised so far/)).not.toBeInTheDocument();
    expect(getEventTotal).not.toHaveBeenCalled();
  });

  it("shows the Event's money total when the flag is on", async () => {
    vi.mocked(getFeatureFlags).mockResolvedValue(flags(true));
    vi.mocked(getEventTotal).mockResolvedValue(123456);
    renderTotal();
    expect(await screen.findByText('$1234.56')).toBeInTheDocument();
    expect(screen.getByText(/Raised so far/)).toBeInTheDocument();
    expect(getEventTotal).toHaveBeenCalledWith('esa-winter');
  });

  it('stays hidden when the total cannot be read', async () => {
    vi.mocked(getFeatureFlags).mockResolvedValue(flags(true));
    vi.mocked(getEventTotal).mockRejectedValue(new Error('down'));
    renderTotal();
    await waitFor(() => expect(getEventTotal).toHaveBeenCalled());
    expect(screen.queryByText(/Raised so far/)).not.toBeInTheDocument();
  });
});
