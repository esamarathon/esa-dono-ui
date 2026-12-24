import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

const moderatorClient = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('../../src/api/moderator', () => ({ default: moderatorClient }));

import {
  ModeratorChannelFilterProvider,
  useModeratorChannelFilter,
} from '../../src/context/ModeratorChannelFilterContext';

const channels = [
  { id: 'c1', name: 'Main', event_id: 'e1', is_active: true },
  { id: 'c2', name: 'Side', event_id: 'e2', is_active: true },
];
const events = [
  { id: 'e1', name: 'Summer', is_active: true },
  { id: 'e2', name: 'Winter', is_active: true },
];

function wrapper({ children }: { children: ReactNode }) {
  return <ModeratorChannelFilterProvider>{children}</ModeratorChannelFilterProvider>;
}

describe('ModeratorChannelFilterContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    moderatorClient.get.mockImplementation((path: string) =>
      Promise.resolve({ data: path === '/channels' ? channels : events }),
    );
  });

  it('loads channels and events and persists the channel selection', async () => {
    const { result } = renderHook(() => useModeratorChannelFilter(), { wrapper });

    await waitFor(() => expect(result.current.channels).toHaveLength(2));
    await waitFor(() => expect(result.current.events).toHaveLength(2));

    act(() => result.current.setSelectedChannelId('c1'));
    expect(localStorage.getItem('moderator_channel_filter')).toBe('c1');
  });

  it('persists the event selection', async () => {
    const { result } = renderHook(() => useModeratorChannelFilter(), { wrapper });
    await waitFor(() => expect(result.current.events).toHaveLength(2));

    act(() => result.current.setSelectedEventId('e1'));
    expect(localStorage.getItem('moderator_event_filter')).toBe('e1');
  });

  it('drops a Channel outside the newly selected Event', async () => {
    const { result } = renderHook(() => useModeratorChannelFilter(), { wrapper });
    await waitFor(() => expect(result.current.channels).toHaveLength(2));

    act(() => result.current.setSelectedChannelId('c2'));
    act(() => result.current.setSelectedEventId('e1'));

    expect(result.current.selectedChannelId).toBeNull();
    expect(localStorage.getItem('moderator_channel_filter')).toBe('null');
  });
});
