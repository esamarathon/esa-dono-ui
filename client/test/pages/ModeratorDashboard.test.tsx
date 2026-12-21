import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const moderatorClient = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('../../src/api/moderator', () => ({ default: moderatorClient }));

import ModeratorDashboard from '../../src/pages/moderator/ModeratorDashboard';

describe('ModeratorDashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders stats', async () => {
    moderatorClient.get.mockResolvedValue({
      data: { pending_entries: 2, active_polls: 3, total_rewards: 4, total_targets: 5 },
    });

    render(<ModeratorDashboard />);

    expect(await screen.findByText('moderator dashboard')).toBeInTheDocument();
    expect(screen.getByText('pending entries')).toBeInTheDocument();
  });

  it('renders per-Event money totals without a per-Channel breakdown', async () => {
    moderatorClient.get.mockResolvedValue({
      data: {
        pending_entries: 2,
        active_polls: 3,
        total_rewards: 4,
        total_targets: 5,
        event_totals: [
          {
            id: 'e1',
            name: 'ESA Winter 2024',
            slug: 'esa-winter-2024',
            is_active: false,
            money_cents: 500,
            donations: 1,
          },
        ],
      },
    });

    render(<ModeratorDashboard />);

    expect(await screen.findByText('Money by Event')).toBeInTheDocument();
    // The inactive Event is listed too.
    expect(screen.getByText('ESA Winter 2024')).toBeInTheDocument();
    // Moderator stats omit `channels`; the table shows Event rows only.
    expect(screen.getByText('$5.00')).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(2);
  });

  it('shows an error when stats fail to load', async () => {
    moderatorClient.get.mockRejectedValue(new Error('boom'));

    render(<ModeratorDashboard />);

    expect(await screen.findByText(/Unable to load moderator stats/)).toBeInTheDocument();
  });
});
