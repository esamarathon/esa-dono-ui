import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const moderatorClient = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
}));

vi.mock('../../src/api/moderator', () => ({ default: moderatorClient }));

import { ModeratorChannelFilterProvider } from '../../src/context/ModeratorChannelFilterContext';
import ModeratorDonations from '../../src/pages/moderator/ModeratorDonations';

const donation = {
  id: 'd1',
  amount_cents: 2500,
  donor_name: 'Alice',
  comment: 'thanks',
  created_at: '2026-01-01T00:00:00Z',
  channel: null,
  moderated: false,
  hidden_from_overlay: false,
};

describe('ModeratorDonations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('lists donations', async () => {
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/donations' ? [donation] : [] }),
    );

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorDonations />
      </ModeratorChannelFilterProvider>,
    );

    expect(await screen.findByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('$25.00')).toBeInTheDocument();
    expect(screen.getByText('UNMODERATED')).toBeInTheDocument();
  });

  it('shows live source-tagged allocations, not obsolete pledge choices or additional contributions', async () => {
    const donationWithPledge = {
      ...donation,
      pledge_amount_cents: 1000,
      allocations: {
        reward: [{ id: 'c1', label: 'T-shirt', amount_cents: 500, source: 'donor' }],
        poll: [{ id: 'v1', label: 'Best Runner: Runner A', amount_cents: 400, source: 'auto' }],
        target: [],
      },
      top_up_cents: 1000,
    };
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/donations' ? [donationWithPledge] : [] }),
    );

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorDonations />
      </ModeratorChannelFilterProvider>,
    );

    expect(await screen.findByText(/T-shirt/)).toBeInTheDocument();
    expect(screen.getByText(/Best Runner: Runner A/)).toBeInTheDocument();
    expect(screen.queryByText(/additional contribution/)).not.toBeInTheDocument();
    expect(screen.getByText('auto')).toBeInTheDocument();
    expect(screen.getByText(/\$10\.00/)).toBeInTheDocument();
  });

  it('shows the empty state', async () => {
    moderatorClient.get.mockResolvedValue({ data: [] });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorDonations />
      </ModeratorChannelFilterProvider>,
    );

    expect(await screen.findByText(/No donations yet/)).toBeInTheDocument();
  });

  it('hides a donation from the overlay without confirmation (#116)', async () => {
    moderatorClient.get.mockResolvedValue({ data: [donation] });
    moderatorClient.patch.mockResolvedValue({ data: {} });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorDonations />
      </ModeratorChannelFilterProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'hide' }));

    await waitFor(() =>
      expect(moderatorClient.patch).toHaveBeenCalledWith('/donations/d1', {
        hidden_from_overlay: true,
      }),
    );
  });

  it('asks for confirmation before un-hiding and does not send when cancelled (#116)', async () => {
    vi.stubGlobal(
      'confirm',
      vi.fn(() => false),
    );
    moderatorClient.get.mockResolvedValue({
      data: [{ ...donation, hidden_from_overlay: true }],
    });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorDonations />
      </ModeratorChannelFilterProvider>,
    );

    expect(await screen.findByText('HIDDEN FROM OVERLAY')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'un-hide' }));

    expect(window.confirm).toHaveBeenCalled();
    expect(moderatorClient.patch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('un-hides a donation after confirmation (#116)', async () => {
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    moderatorClient.get.mockResolvedValue({
      data: [{ ...donation, hidden_from_overlay: true }],
    });
    moderatorClient.patch.mockResolvedValue({ data: {} });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorDonations />
      </ModeratorChannelFilterProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'un-hide' }));

    await waitFor(() =>
      expect(moderatorClient.patch).toHaveBeenCalledWith('/donations/d1', {
        hidden_from_overlay: false,
      }),
    );
    vi.unstubAllGlobals();
  });

  it('narrows donations to the selected Event', async () => {
    localStorage.setItem('moderator_event_filter', 'e1');
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({
        data:
          path === '/donations'
            ? [
                { ...donation, event_id: 'e1' },
                { ...donation, id: 'd2', donor_name: 'Bob', event_id: 'e2' },
              ]
            : [],
      }),
    );

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorDonations />
      </ModeratorChannelFilterProvider>,
    );

    expect(await screen.findByText('Alice')).toBeInTheDocument();
    expect(screen.queryByText('Bob')).not.toBeInTheDocument();
  });
});
