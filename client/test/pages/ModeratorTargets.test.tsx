import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const moderatorClient = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('../../src/api/moderator', () => ({ default: moderatorClient }));

import { ModeratorChannelFilterProvider } from '../../src/context/ModeratorChannelFilterContext';
import ModeratorTargets from '../../src/pages/moderator/ModeratorTargets';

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

describe('ModeratorTargets', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('lists fund targets', async () => {
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/targets' ? [target] : [] }),
    );

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorTargets />
      </ModeratorChannelFilterProvider>,
    );

    expect(await screen.findByText('Race entry')).toBeInTheDocument();
    expect(screen.getByText('$7.50 allocated / target $20.00')).toBeInTheDocument();
  });

  it('creates a target', async () => {
    moderatorClient.get.mockResolvedValue({ data: [] });
    moderatorClient.post.mockResolvedValue({ data: { id: 'g2' } });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorTargets />
      </ModeratorChannelFilterProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '+ new target' }));
    expect(screen.getByText('new target')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() =>
      expect(moderatorClient.post).toHaveBeenCalledWith('/targets', expect.any(Object)),
    );
  });

  it('deletes a target after confirmation', async () => {
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/targets' ? [target] : [] }),
    );
    moderatorClient.delete.mockResolvedValue({ data: { success: true } });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorTargets />
      </ModeratorChannelFilterProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'delete' }));

    await waitFor(() => expect(moderatorClient.delete).toHaveBeenCalledWith('/targets/g1'));
    vi.unstubAllGlobals();
  });

  it('edits a target', async () => {
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/targets' ? [target] : [] }),
    );
    moderatorClient.put.mockResolvedValue({ data: { ...target, title: 'Updated' } });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorTargets />
      </ModeratorChannelFilterProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'edit' }));
    expect(screen.getByText('edit target')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() =>
      expect(moderatorClient.put).toHaveBeenCalledWith('/targets/g1', expect.any(Object)),
    );
  });

  it('filters targets to the selected Event', async () => {
    localStorage.setItem('moderator_event_filter', 'e1');
    const rows = [
      { ...target, id: 'g1', title: 'Race entry', channel_id: null, event_id: 'e1' },
      { ...target, id: 'g2', title: 'Other Event target', channel_id: null, event_id: 'e2' },
    ];
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/targets' ? rows : [] }),
    );

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorTargets />
      </ModeratorChannelFilterProvider>,
    );

    expect(await screen.findByText('Race entry')).toBeInTheDocument();
    expect(screen.queryByText('Other Event target')).not.toBeInTheDocument();
  });
});
