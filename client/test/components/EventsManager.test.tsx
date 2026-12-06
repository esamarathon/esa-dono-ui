import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AxiosInstance } from 'axios';
import EventsManager from '../../src/components/EventsManager';
import type { Event } from '../../src/types';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }));
const client = api as unknown as AxiosInstance;

const event: Event = {
  id: 'e1',
  name: 'Marathon',
  slug: 'marathon',
  is_active: false,
  ended_at: null,
  ended_by: null,
  end_undone_at: null,
  end_undone_by: null,
  primary_channel_id: null,
  theme: 'winter',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

function mockGet(events: Event[], channels: unknown[] = []) {
  api.get.mockImplementation((path: string) =>
    Promise.resolve({ data: path === '/channels' ? channels : events }),
  );
}

describe('EventsManager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sends the chosen Event theme on create (#394)', async () => {
    mockGet([]);
    api.post.mockResolvedValue({ data: { id: 'e2', name: 'Winter Blast' } });

    render(<EventsManager client={client} />);

    fireEvent.click(await screen.findByRole('button', { name: '+ new event' }));
    fireEvent.change(screen.getAllByRole('textbox')[0]!, { target: { value: 'Winter Blast' } });
    fireEvent.change(screen.getAllByRole('combobox')[0]!, { target: { value: 'winter' } });
    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/events', {
        name: 'Winter Blast',
        theme: 'winter',
      }),
    );
  });

  it('sends null when no theme is chosen (#394)', async () => {
    mockGet([]);
    api.post.mockResolvedValue({ data: { id: 'e2', name: 'Hekathon' } });

    render(<EventsManager client={client} />);

    fireEvent.click(await screen.findByRole('button', { name: '+ new event' }));
    fireEvent.change(screen.getAllByRole('textbox')[0]!, { target: { value: 'Hekathon' } });
    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/events', { name: 'Hekathon', theme: null }),
    );
  });

  it('opens the edit modal with the Event theme and saves a change (#394)', async () => {
    mockGet([event]);
    api.put.mockResolvedValue({ data: { ...event, theme: 'summer' } });

    render(<EventsManager client={client} />);

    fireEvent.click(await screen.findByRole('button', { name: 'edit' }));
    const select = screen.getAllByRole('combobox')[0]!;
    expect(select).toHaveValue('winter');
    fireEvent.change(select, { target: { value: 'summer' } });
    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/events/e1', {
        name: 'Marathon',
        slug: 'marathon',
        primary_channel_id: null,
        theme: 'summer',
      }),
    );
  });
});
