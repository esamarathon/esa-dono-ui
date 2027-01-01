import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

vi.mock('../../src/api/auctions', () => ({
  getAuctions: vi.fn(),
  placeBid: vi.fn(),
}));
vi.mock('../../src/api/featureFlags', () => ({ getFeatureFlags: vi.fn() }));

import Auctions from '../../src/pages/Auctions';
import { FeatureFlagsProvider } from '../../src/context/FeatureFlagsContext';
import { getFeatureFlags } from '../../src/api/featureFlags';
import { getAuctions, placeBid } from '../../src/api/auctions';
import type { Auction } from '../../src/types';

const openAuction: Auction = {
  event_id: 'e1',
  id: 'a1',
  title: 'Signed Guitar',
  description: 'A rare find',
  type: 'PHYSICAL',
  starting_price_cents: 1000,
  min_increment_cents: 100,
  current_bid_cents: null,
  min_next_bid_cents: 1000,
  ends_at: new Date(Date.now() + 3_600_000).toISOString(),
  status: 'OPEN',
};

function renderAuctions() {
  return render(
    <MemoryRouter initialEntries={['/auctions']}>
      <FeatureFlagsProvider>
        <Routes>
          <Route path="/" element={<div>Home page</div>} />
          <Route path="/auctions" element={<Auctions />} />
        </Routes>
      </FeatureFlagsProvider>
    </MemoryRouter>,
  );
}

describe('Auctions page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getFeatureFlags).mockResolvedValue({
      auctions: true,
      'auto-approve-custom-entries': false,
      'auto-poll-pick': false,
      'auto-poll-pick-with-comment': false,
      'auto-target-pick-with-comment': false,
      feedback: false,
      'seasonal-themes': false,
    });
  });

  it('shows an empty state when there are no auctions', async () => {
    vi.mocked(getAuctions).mockResolvedValue([]);
    renderAuctions();
    expect(await screen.findByText('No auctions right now.')).toBeInTheDocument();
  });

  it('renders an open auction with current bid and a bid form', async () => {
    vi.mocked(getAuctions).mockResolvedValue([openAuction]);
    renderAuctions();
    expect(await screen.findByText('Signed Guitar')).toBeInTheDocument();
    expect(screen.getByText('$10.00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bid' })).toBeInTheDocument();
  });

  it('places a bid and reloads the list', async () => {
    vi.mocked(getAuctions).mockResolvedValue([openAuction]);
    vi.mocked(placeBid).mockResolvedValue({ success: true });

    renderAuctions();
    await screen.findByText('Signed Guitar');

    fireEvent.click(screen.getByRole('button', { name: 'Bid' }));

    await waitFor(() => expect(placeBid).toHaveBeenCalledWith('a1', 1000));
    await waitFor(() => expect(getAuctions).toHaveBeenCalledTimes(2));
  });

  it('shows a validation error for an invalid bid amount', async () => {
    vi.mocked(getAuctions).mockResolvedValue([openAuction]);
    renderAuctions();
    await screen.findByText('Signed Guitar');

    const input = screen.getByRole('spinbutton');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Bid' }));

    expect(await screen.findByText('Enter a valid bid amount.')).toBeInTheDocument();
    expect(placeBid).not.toHaveBeenCalled();
  });

  it('shows a server error message when the bid is rejected', async () => {
    vi.mocked(getAuctions).mockResolvedValue([openAuction]);
    vi.mocked(placeBid).mockRejectedValue({
      response: { data: { error: 'You are already the highest bidder' } },
    });

    renderAuctions();
    await screen.findByText('Signed Guitar');
    fireEvent.click(screen.getByRole('button', { name: 'Bid' }));

    expect(await screen.findByText('You are already the highest bidder')).toBeInTheDocument();
  });

  it('does not show a bid form for a closed auction', async () => {
    vi.mocked(getAuctions).mockResolvedValue([{ ...openAuction, status: 'SETTLED' }]);
    renderAuctions();
    await screen.findByText('Signed Guitar');
    expect(screen.queryByRole('button', { name: 'Bid' })).not.toBeInTheDocument();
    expect(screen.getByText('settled')).toBeInTheDocument();
  });

  it('shows a highest-bidder badge and hides the bid form when the user leads', async () => {
    vi.mocked(getAuctions).mockResolvedValue([
      { ...openAuction, current_bid_cents: 1000, is_current_highest_bidder: true },
    ]);
    renderAuctions();
    await screen.findByText('Signed Guitar');
    expect(screen.getByText(/highest bidder/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bid' })).not.toBeInTheDocument();
  });

  it('does not show a highest-bidder badge when the user does not lead', async () => {
    vi.mocked(getAuctions).mockResolvedValue([
      { ...openAuction, current_bid_cents: 1000, is_current_highest_bidder: false },
    ]);
    renderAuctions();
    await screen.findByText('Signed Guitar');
    expect(screen.queryByText(/highest bidder/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bid' })).toBeInTheDocument();
  });

  it('redirects to / and fetches nothing when the flag is off', async () => {
    vi.mocked(getFeatureFlags).mockResolvedValue({
      auctions: false,
      'auto-approve-custom-entries': false,
      'auto-poll-pick': false,
      'auto-poll-pick-with-comment': false,
      'auto-target-pick-with-comment': false,
      feedback: false,
      'seasonal-themes': false,
    });
    renderAuctions();
    expect(await screen.findByText('Home page')).toBeInTheDocument();
    expect(getAuctions).not.toHaveBeenCalled();
  });

  it('renders neither the list nor a redirect while the flag fetch is still running', () => {
    vi.mocked(getFeatureFlags).mockReturnValue(new Promise(() => {}));
    renderAuctions();
    expect(screen.queryByText('Home page')).not.toBeInTheDocument();
    expect(getAuctions).not.toHaveBeenCalled();
  });
});
