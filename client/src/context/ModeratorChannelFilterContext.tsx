import { createContext, useContext, useState, useEffect, type ReactNode } from 'react';
import type { Channel, Event } from '../types';
import moderatorClient from '../api/moderator';
import { readStorage, writeStorage } from '../lib/storage';

const CHANNEL_STORAGE_KEY = 'moderator_channel_filter';
const EVENT_STORAGE_KEY = 'moderator_event_filter';

interface ModeratorChannelFilterContextValue {
  channels: Channel[];
  events: Event[];
  selectedEventId: string | null;
  selectedChannelId: string | null;
  setSelectedEventId: (id: string | null) => void;
  setSelectedChannelId: (id: string | null) => void;
}

const ModeratorChannelFilterContext = createContext<ModeratorChannelFilterContextValue | null>(
  null,
);

export function useModeratorChannelFilter() {
  const ctx = useContext(ModeratorChannelFilterContext);
  if (!ctx) {
    throw new Error('useModeratorChannelFilter must be used within ModeratorChannelFilterProvider');
  }
  return ctx;
}

function readSelection(key: string): string | null {
  const raw = readStorage(key);
  return raw === '' || raw === 'null' || raw === null ? null : raw;
}

export function ModeratorChannelFilterProvider({ children }: { children: ReactNode }) {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [selectedChannelId, setSelectedChannelIdState] = useState<string | null>(() =>
    readSelection(CHANNEL_STORAGE_KEY),
  );
  const [selectedEventId, setSelectedEventIdState] = useState<string | null>(() =>
    readSelection(EVENT_STORAGE_KEY),
  );

  useEffect(() => {
    moderatorClient.get('/channels').then((r) => setChannels(r.data));
    moderatorClient.get('/events').then((r) => setEvents(r.data));
  }, []);

  const setSelectedChannelId = (id: string | null) => {
    setSelectedChannelIdState(id);
    writeStorage(CHANNEL_STORAGE_KEY, id ?? 'null');
  };

  // Event selects, Channel narrows: a Channel outside the new Event would
  // filter every page to nothing, so it is dropped with the old Event.
  const setSelectedEventId = (id: string | null) => {
    setSelectedEventIdState(id);
    writeStorage(EVENT_STORAGE_KEY, id ?? 'null');
    if (id && selectedChannelId) {
      const channel = channels.find((c) => c.id === selectedChannelId);
      if (channel && channel.event_id !== id) setSelectedChannelId(null);
    }
  };

  return (
    <ModeratorChannelFilterContext.Provider
      value={{
        channels,
        events,
        selectedEventId,
        selectedChannelId,
        setSelectedEventId,
        setSelectedChannelId,
      }}
    >
      {children}
    </ModeratorChannelFilterContext.Provider>
  );
}
