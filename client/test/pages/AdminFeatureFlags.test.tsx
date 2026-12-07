import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const adminClient = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
}));

vi.mock('../../src/api/admin', () => ({ default: adminClient }));

import AdminFeatureFlags from '../../src/pages/admin/AdminFeatureFlags';

const flag = {
  id: 'f1',
  name: 'auctions',
  description: 'Silent auctions: donor bidding, closing items and winner payment.',
  is_enabled: false,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

describe('AdminFeatureFlags', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lists flags with their read-only description and state', async () => {
    adminClient.get.mockResolvedValue({ data: [flag] });

    render(<AdminFeatureFlags />);

    expect(await screen.findByText('auctions')).toBeInTheDocument();
    expect(screen.getByText(/Silent auctions/)).toBeInTheDocument();
    expect(screen.getByText('DISABLED')).toBeInTheDocument();
  });

  it('toggles a flag on and reloads the list', async () => {
    adminClient.get.mockResolvedValue({ data: [flag] });
    adminClient.patch.mockResolvedValue({ data: { ...flag, is_enabled: true } });

    render(<AdminFeatureFlags />);

    fireEvent.click(await screen.findByRole('button', { name: 'enable' }));

    await waitFor(() =>
      expect(adminClient.patch).toHaveBeenCalledWith('/feature-flags/auctions', { enabled: true }),
    );
    await waitFor(() => expect(adminClient.get).toHaveBeenCalledTimes(2));
  });

  it('offers no create or delete controls (flags come from migrations)', async () => {
    adminClient.get.mockResolvedValue({ data: [flag] });

    render(<AdminFeatureFlags />);

    await screen.findByText('auctions');
    expect(screen.queryByRole('button', { name: 'delete' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'create flag' })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Flag name/)).not.toBeInTheDocument();
  });

  it('lists the catalogued seasonal-themes flag (the site-wide switch)', async () => {
    adminClient.get.mockResolvedValue({
      data: [
        flag,
        {
          ...flag,
          id: 'f2',
          name: 'seasonal-themes',
          description: 'Winter/Summer seasonal theme overlay on top of the light/dark mode.',
        },
      ],
    });

    render(<AdminFeatureFlags />);

    expect(await screen.findByText('seasonal-themes')).toBeInTheDocument();
  });

  it('hides a row the code does not consult', async () => {
    adminClient.get.mockResolvedValue({
      data: [
        flag,
        {
          ...flag,
          id: 'f2',
          name: 'legacy-flag',
          description: 'A flag no code consults any more.',
        },
      ],
    });

    render(<AdminFeatureFlags />);

    await screen.findByText('auctions');
    expect(screen.queryByText('legacy-flag')).not.toBeInTheDocument();
  });
});
