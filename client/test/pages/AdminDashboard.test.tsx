import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const adminClient = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('../../src/api/admin', () => ({ default: adminClient }));

import AdminDashboard from '../../src/pages/admin/AdminDashboard';

describe('AdminDashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the stat cards', async () => {
    adminClient.get.mockResolvedValue({
      data: {
        total_raised_cents: 12345,
        donors: 3,
        donations: 5,
        claims: 2,
        pledges: { open: 1, overdue: 0 },
        wallet_credit_cents: { available: 0, held: 0 },
      },
    });

    render(<AdminDashboard />);

    expect(await screen.findByText('$123.45')).toBeInTheDocument();
    expect(screen.getByText('total raised')).toBeInTheDocument();
    expect(screen.getByText('donors')).toBeInTheDocument();
  });

  it('renders available Wallet credit with the pooled stats contract', async () => {
    adminClient.get.mockResolvedValue({
      data: {
        total_raised_cents: 12345,
        donors: 3,
        donations: 5,
        claims: 2,
        pledges: { open: 1, overdue: 0 },
        wallet_credit_cents: { available: 4000, held: 500 },
      },
    });

    render(<AdminDashboard />);

    expect(await screen.findByText('Wallet credit available')).toBeInTheDocument();
    expect(screen.getByText('$40.00')).toBeInTheDocument();
    expect(screen.getByText('Wallet credit held')).toBeInTheDocument();
    expect(screen.getByText('Needs attention')).toBeInTheDocument();
  });

  it('renders per-channel totals when present', async () => {
    adminClient.get.mockResolvedValue({
      data: {
        total_raised_cents: 0,
        donors: 0,
        donations: 0,
        claims: 0,
        pledges: { open: 0, overdue: 0 },
        wallet_credit_cents: { available: 0, held: 0 },
        channels: [{ id: 'c1', name: 'Main', raised_cents: 500, donations: 2 }],
      },
    });

    render(<AdminDashboard />);

    expect(await screen.findByText('Money by Channel')).toBeInTheDocument();
    expect(screen.getByText('Incentives by Channel (not money)')).toBeInTheDocument();
    expect(screen.getAllByText('Main')).toHaveLength(2);
  });

  it('renders per-Event money totals with their Channels beneath', async () => {
    adminClient.get.mockResolvedValue({
      data: {
        total_raised_cents: 0,
        donors: 0,
        donations: 0,
        claims: 0,
        pledges: { open: 0, overdue: 0 },
        wallet_credit_cents: { available: 0, held: 0 },
        event_totals: [
          {
            id: 'e1',
            name: 'ESA Summer 2025',
            slug: 'esa-summer-2025',
            is_active: false,
            money_cents: 123456,
            donations: 7,
            channels: [
              {
                id: 'c1',
                name: 'Stream 1',
                slug: 'stream-1',
                is_active: true,
                money_cents: 123456,
                donations: 7,
              },
            ],
          },
        ],
      },
    });

    render(<AdminDashboard />);

    expect(await screen.findByText('Money by Event')).toBeInTheDocument();
    // The inactive Event is listed too.
    expect(screen.getByText('ESA Summer 2025')).toBeInTheDocument();
    expect(screen.getByText('Stream 1')).toBeInTheDocument();
    expect(screen.getAllByText('$1234.56')).toHaveLength(2);
  });

  it('shows an error when the stats request fails', async () => {
    adminClient.get.mockRejectedValue(new Error('boom'));

    render(<AdminDashboard />);

    expect(await screen.findByText('Failed to load stats.')).toBeInTheDocument();
  });
});
