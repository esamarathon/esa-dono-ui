import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const moderatorClient = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), delete: vi.fn() }));

vi.mock('../../src/api/moderator', () => ({ default: moderatorClient }));

import ModeratorBanner from '../../src/pages/moderator/ModeratorBanner';

describe('ModeratorBanner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fills the form from the kept row and shows who last edited it', async () => {
    moderatorClient.get.mockResolvedValue({
      data: {
        id: '1',
        message: 'existing message',
        level: null,
        is_active: true,
        updated_by: 'mod@example.com',
        updated_at: '2026-01-02T03:04:05.000Z',
      },
    });

    render(<ModeratorBanner />);

    await screen.findByDisplayValue('existing message');
    expect(screen.getByText(/site-wide banner, affects all channels/i)).toBeInTheDocument();
    expect(screen.getByText(/last edited by mod@example.com/)).toBeInTheDocument();
  });

  it('saves the message with the selected level', async () => {
    moderatorClient.get.mockResolvedValue({
      data: {
        id: null,
        message: '',
        level: null,
        is_active: false,
        updated_by: null,
        updated_at: null,
      },
    });
    moderatorClient.put.mockResolvedValue({
      data: {
        id: '1',
        message: 'urgent notice',
        level: 'CRITICAL',
        is_active: true,
        updated_by: 'mod@example.com',
        updated_at: '2026-01-02T03:04:05.000Z',
      },
    });

    render(<ModeratorBanner />);

    await waitFor(() => expect(moderatorClient.get).toHaveBeenCalled());

    fireEvent.change(screen.getByPlaceholderText(/enter announcement message/i), {
      target: { value: 'urgent notice' },
    });
    fireEvent.change(screen.getByLabelText(/severity/i), { target: { value: 'CRITICAL' } });
    fireEvent.click(screen.getByRole('button', { name: /save banner/i }));

    await waitFor(() =>
      expect(moderatorClient.put).toHaveBeenCalledWith('/banner', {
        message: 'urgent notice',
        level: 'CRITICAL',
      }),
    );
  });

  it('clears through the API and keeps the retained message in the form', async () => {
    moderatorClient.get.mockResolvedValueOnce({
      data: {
        id: '1',
        message: 'to clear',
        level: 'INFO',
        is_active: true,
        updated_by: 'mod@example.com',
        updated_at: '2026-01-02T03:04:05.000Z',
      },
    });
    moderatorClient.get.mockResolvedValueOnce({
      data: {
        id: '1',
        message: 'to clear',
        level: 'INFO',
        is_active: false,
        updated_by: 'admin',
        updated_at: '2026-01-02T03:05:00.000Z',
      },
    });
    moderatorClient.delete.mockResolvedValue({ data: { success: true } });

    render(<ModeratorBanner />);

    await screen.findByDisplayValue('to clear');
    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));

    await waitFor(() => expect(moderatorClient.delete).toHaveBeenCalledWith('/banner'));
    // Soft clear: the message stays in the form for re-posting.
    expect(await screen.findByDisplayValue('to clear')).toBeInTheDocument();
  });
});
