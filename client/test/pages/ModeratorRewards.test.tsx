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
import ModeratorRewards from '../../src/pages/moderator/ModeratorRewards';

const reward = {
  id: 'r1',
  title: 'T-shirt',
  type: 'PHYSICAL',
  cost_cents: 2000,
  quantity_total: 10,
  quantity_claimed: 2,
  is_active: true,
  channel_id: null,
};

describe('ModeratorRewards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('lists rewards', async () => {
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/rewards' ? [reward] : [] }),
    );

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorRewards />
      </ModeratorChannelFilterProvider>,
    );

    expect(await screen.findByText('T-shirt')).toBeInTheDocument();
    expect(screen.getByText(/PHYSICAL · current price \$20\.00/)).toBeInTheDocument();
  });

  it('creates a reward', async () => {
    moderatorClient.get.mockResolvedValue({ data: [] });
    moderatorClient.post.mockResolvedValue({ data: { id: 'r2' } });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorRewards />
      </ModeratorChannelFilterProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '+ new reward' }));
    expect(screen.getByText('new reward')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() =>
      expect(moderatorClient.post).toHaveBeenCalledWith('/rewards', expect.any(Object)),
    );
  });

  it('deletes a reward after confirmation', async () => {
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/rewards' ? [reward] : [] }),
    );
    moderatorClient.delete.mockResolvedValue({ data: { success: true } });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorRewards />
      </ModeratorChannelFilterProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'delete' }));

    await waitFor(() => expect(moderatorClient.delete).toHaveBeenCalledWith('/rewards/r1'));
    vi.unstubAllGlobals();
  });

  it('edits a reward', async () => {
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/rewards' ? [reward] : [] }),
    );
    moderatorClient.put.mockResolvedValue({ data: { ...reward, title: 'Updated' } });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorRewards />
      </ModeratorChannelFilterProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'edit' }));
    expect(screen.getByText('edit reward')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() =>
      expect(moderatorClient.put).toHaveBeenCalledWith('/rewards/r1', expect.any(Object)),
    );
  });

  it('shows the custom type label field when CUSTOM type is selected', async () => {
    moderatorClient.get.mockResolvedValue({ data: [] });
    moderatorClient.post.mockResolvedValue({ data: { id: 'r2' } });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorRewards />
      </ModeratorChannelFilterProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '+ new reward' }));
    // change the type select to CUSTOM
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0]!, { target: { value: 'CUSTOM' } });

    expect(screen.getByText('custom type label')).toBeInTheDocument();
  });

  it('filters per Event and Channel: shared of the Event stays, a sibling Channel and another Event go', async () => {
    localStorage.setItem('moderator_event_filter', 'e1');
    localStorage.setItem('moderator_channel_filter', 'c1');
    const rows = [
      { ...reward, id: 'r1', title: 'Shared Summer', channel_id: null, event_id: 'e1' },
      { ...reward, id: 'r2', title: 'Main only', channel_id: 'c1', event_id: 'e1' },
      { ...reward, id: 'r3', title: 'Side only', channel_id: 'c2', event_id: 'e1' },
      { ...reward, id: 'r4', title: 'Shared Winter', channel_id: null, event_id: 'e2' },
    ];
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({
        data:
          path === '/rewards'
            ? rows
            : path === '/channels'
              ? [
                  { id: 'c1', name: 'Main', event_id: 'e1', is_active: true },
                  { id: 'c2', name: 'Side', event_id: 'e1', is_active: true },
                ]
              : path === '/events'
                ? [
                    { id: 'e1', name: 'Summer', is_active: true },
                    { id: 'e2', name: 'Winter', is_active: true },
                  ]
                : [],
      }),
    );

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorRewards />
      </ModeratorChannelFilterProvider>,
    );

    expect(await screen.findByText('Shared Summer')).toBeInTheDocument();
    expect(screen.getByText('Main only')).toBeInTheDocument();
    expect(screen.queryByText('Side only')).not.toBeInTheDocument();
    expect(screen.queryByText('Shared Winter')).not.toBeInTheDocument();
  });

  it('hides the incentives of a deactivated Event by default', async () => {
    const rows = [
      { ...reward, id: 'r1', title: 'Shared Summer', channel_id: null, event_id: 'e1' },
      { ...reward, id: 'r2', title: 'Shared Autumn', channel_id: null, event_id: 'e3' },
    ];
    // The Events load is held back so the default view is observable before
    // and after the deactivated Event is known.
    let resolveEvents: ((r: { data: unknown[] }) => void) | undefined;
    moderatorClient.get.mockImplementation((path: string) => {
      if (path === '/rewards') return Promise.resolve({ data: rows });
      if (path === '/events')
        return new Promise((resolve) => {
          resolveEvents = resolve;
        });
      return Promise.resolve({ data: [] });
    });

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorRewards />
      </ModeratorChannelFilterProvider>,
    );

    expect(await screen.findByText('Shared Autumn')).toBeInTheDocument();
    resolveEvents!({
      data: [
        { id: 'e1', name: 'Summer', is_active: true },
        { id: 'e3', name: 'Autumn', is_active: false },
      ],
    });
    expect(await screen.findByText('Shared Summer')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Shared Autumn')).not.toBeInTheDocument());
  });

  it("shows a deactivated Event's incentives when that Event is selected", async () => {
    localStorage.setItem('moderator_event_filter', 'e3');
    const rows = [
      { ...reward, id: 'r1', title: 'Shared Summer', channel_id: null, event_id: 'e1' },
      { ...reward, id: 'r2', title: 'Shared Autumn', channel_id: null, event_id: 'e3' },
    ];
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({
        data:
          path === '/rewards'
            ? rows
            : path === '/events'
              ? [
                  { id: 'e1', name: 'Summer', is_active: true },
                  { id: 'e3', name: 'Autumn', is_active: false },
                ]
              : [],
      }),
    );

    render(
      <ModeratorChannelFilterProvider>
        <ModeratorRewards />
      </ModeratorChannelFilterProvider>,
    );

    expect(await screen.findByText('Shared Autumn')).toBeInTheDocument();
    expect(screen.queryByText('Shared Summer')).not.toBeInTheDocument();
  });
});
