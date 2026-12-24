import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  listServiceTokens: vi.fn(),
  createServiceToken: vi.fn(),
  revokeServiceToken: vi.fn(),
  rotateServiceToken: vi.fn(),
}));

vi.mock('../../src/api/admin', () => mocks);

import AdminTokens from '../../src/pages/admin/AdminTokens';

describe('AdminTokens', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listServiceTokens.mockResolvedValue([]);
    mocks.createServiceToken.mockResolvedValue({ secret: 'svc_id_secret' });
  });

  it('expires a token at the end of the chosen day in local time', async () => {
    render(<AdminTokens />);
    fireEvent.click(await screen.findByRole('button', { name: '+ new service token' }));
    fireEvent.change(screen.getByPlaceholderText('e.g. staging reconcile script'), {
      target: { value: 'overlay' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'feed:read' }));
    fireEvent.change(document.querySelector('input[type="date"]')!, {
      target: { value: '2027-02-28' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'create' }));

    await waitFor(() => expect(mocks.createServiceToken).toHaveBeenCalledTimes(1));
    expect(mocks.createServiceToken.mock.calls[0]![0].expires_at).toBe(
      new Date(2027, 1, 28, 23, 59, 59, 999).toISOString(),
    );
  });
});
