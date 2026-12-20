import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  adminClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  refundTarget: vi.fn(),
  getReversalPreview: vi.fn(),
}));

vi.mock('../../src/api/admin', () => ({
  default: mocks.adminClient,
  refundTarget: mocks.refundTarget,
  getReversalPreview: mocks.getReversalPreview,
}));

import AdminTargets from '../../src/pages/admin/AdminTargets';

const target = {
  id: 'g1',
  title: 'Race entry',
  description: null,
  current_cents: 750,
  target_cents: 2000,
  is_active: true,
  is_complete: false,
  channel_id: null,
};

describe('AdminTargets', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('alert', vi.fn());
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists targets', async () => {
    mocks.adminClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/targets' ? [target] : [] }),
    );
    render(<AdminTargets />);
    expect(await screen.findByText('Race entry')).toBeInTheDocument();
  });

  it('creates a target', async () => {
    mocks.adminClient.get.mockResolvedValue({ data: [] });
    mocks.adminClient.post.mockResolvedValue({ data: { id: 'g2' } });
    render(<AdminTargets />);
    fireEvent.click(await screen.findByRole('button', { name: '+ new target' }));
    expect(screen.getByText('new target')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() =>
      expect(mocks.adminClient.post).toHaveBeenCalledWith('/targets', expect.any(Object)),
    );
  });

  it('edits a target', async () => {
    mocks.adminClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/targets' ? [target] : [] }),
    );
    mocks.adminClient.put.mockResolvedValue({ data: target });
    render(<AdminTargets />);
    fireEvent.click(await screen.findByRole('button', { name: 'edit' }));
    expect(screen.getByText('edit target')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() =>
      expect(mocks.adminClient.put).toHaveBeenCalledWith('/targets/g1', expect.any(Object)),
    );
  });

  it('deletes a target after confirmation', async () => {
    mocks.getReversalPreview.mockResolvedValue({
      destinations: [
        {
          destination: 'Pool credit',
          category: 'target',
          donation_id: 'd1',
          credit_id: null,
          amount_cents: 750,
        },
      ],
    });
    mocks.adminClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/targets' ? [target] : [] }),
    );
    mocks.adminClient.delete.mockResolvedValue({ data: { success: true } });
    render(<AdminTargets />);
    fireEvent.click(await screen.findByRole('button', { name: 'delete' }));
    await waitFor(() => expect(mocks.adminClient.delete).toHaveBeenCalledWith('/targets/g1'));
  });

  it('does not offer or send a manual completion override when editing a target', async () => {
    mocks.adminClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/targets' ? [target] : [] }),
    );
    mocks.adminClient.put.mockResolvedValue({ data: target });
    render(<AdminTargets />);
    fireEvent.click(await screen.findByRole('button', { name: 'edit' }));
    expect(screen.queryByLabelText('mark complete')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() => expect(mocks.adminClient.put).toHaveBeenCalled());
    expect(mocks.adminClient.put.mock.calls[0]![1]).not.toHaveProperty('is_complete');
  });

  it('shows the complete badge for a finished target', async () => {
    mocks.adminClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/targets' ? [{ ...target, is_complete: true }] : [] }),
    );
    render(<AdminTargets />);
    expect(await screen.findByText('complete')).toBeInTheDocument();
  });

  it('refunds contributions to a target', async () => {
    mocks.getReversalPreview.mockResolvedValue({
      destinations: [
        {
          destination: 'Pool credit',
          category: 'target',
          donation_id: 'd1',
          credit_id: null,
          amount_cents: 750,
        },
      ],
    });
    mocks.adminClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/targets' ? [target] : [] }),
    );
    mocks.refundTarget.mockResolvedValue({
      success: true,
      refunded_count: 1,
      refunded_cents: 750,
    });

    render(<AdminTargets />);

    fireEvent.click(await screen.findByRole('button', { name: 'reverse contributions' }));

    await waitFor(() => expect(mocks.refundTarget).toHaveBeenCalledWith('g1'));
    expect(window.confirm).toHaveBeenCalledWith(
      expect.stringContaining('+$7.50 target Pool credit of donation d1'),
    );
  });
});
