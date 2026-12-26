// PROTOTYPE — THROWAWAY (#576). The Events that are running, and which one this visit is about.
// Shared by the navbar total and the main page. The choice lasts for the browser tab.
import { useEffect, useSyncExternalStore } from 'react';
import { useLocation, useMatch } from 'react-router-dom';
import { getEventTotal } from '../../api/campaign';
import { getPublicEvents } from '../../api/events';
import { getPolls } from '../../api/polls';
import { getRewards } from '../../api/rewards';
import { getTargets } from '../../api/targets';
import { useOptionalDraftPledge } from '../../context/DraftPledgeContext';
import { readBoundEventId, writeBoundEventId } from '../../lib/theme';
import type { Poll, PublicEvent, Reward, Target } from '../../types';
import {
  LONG_SAMPLE,
  OTHER_POLLS,
  OTHER_REWARDS,
  OTHER_TARGETS,
  SAMPLE,
  SAMPLE_EVENTS,
} from './sampleData';

const KEY = 'proto576';

export interface SiteEvent extends PublicEvent {
  /** Event has no charity field yet (#576): sample value everywhere. */
  charity: string;
  raisedCents: number | null;
}
interface Site {
  events: SiteEvent[];
  polls: Poll[];
  targets: Target[];
  rewards: Reward[];
  sample: boolean;
}
interface Prefs {
  variant?: string;
  data?: string;
  events?: string;
  eventId?: string;
  /** `off`: Review as today, without the automatic rows of #516. */
  auto?: string;
  /** Wallet credit in dollars. */
  wallet?: string;
}
interface State {
  prefs: Prefs;
  site: Site | null;
  /** Incentives picked on the main page: a switch of Event drops them. */
  picks: number;
}

const readPrefs = (): Prefs => JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Prefs;
let state: State = { prefs: readPrefs(), site: null, picks: 0 };
let loadedFor: string | null = null;
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  if (next.prefs) sessionStorage.setItem(KEY, JSON.stringify(next.prefs));
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

function sampleSite({ data, events }: Prefs): Site {
  const base = data === 'long' ? LONG_SAMPLE : SAMPLE;
  return {
    events: SAMPLE_EVENTS.slice(0, Math.max(1, Number(events) || 1)),
    polls: [...base.polls, ...OTHER_POLLS],
    targets: [...base.targets, ...OTHER_TARGETS],
    rewards: [...base.rewards, ...OTHER_REWARDS],
    sample: true,
  };
}
async function load(prefs: Prefs): Promise<Site> {
  if (prefs.data || prefs.events) return sampleSite(prefs);
  const [events, polls, targets, rewards] = await Promise.all([
    getPublicEvents(),
    getPolls(),
    getTargets(),
    getRewards(),
  ]);
  if (events.length === 0) return sampleSite(prefs);
  // The `event-total` flag is ignored here: the rule is that the total always shows.
  const totals = await Promise.all(events.map((e) => getEventTotal(e.slug).catch(() => null)));
  return {
    events: events.map((e, i) => ({
      ...e,
      charity: SAMPLE.charity,
      raisedCents: totals[i] ?? null,
    })),
    polls,
    targets,
    rewards,
    sample: false,
  };
}

/** Reads the URL's prototype settings, loads once per setting. */
export function useSite(): State {
  const { search } = useLocation();
  useEffect(() => {
    const params = new URLSearchParams(search);
    if (params.get('variant') === 'off') return;
    const prefs = { ...state.prefs };
    for (const key of ['variant', 'data', 'events', 'auto', 'wallet'] as const) {
      const value = params.get(key);
      if (value) prefs[key] = value;
    }
    if (JSON.stringify(prefs) !== sessionStorage.getItem(KEY)) set({ prefs });
    const wanted = `${prefs.data}|${prefs.events}`;
    if (loadedFor === wanted) return;
    loadedFor = wanted;
    load(prefs)
      .catch(() => sampleSite(prefs))
      .then((site) => loadedFor === wanted && set({ site }));
  }, [search]);
  return useSyncExternalStore(subscribe, () => state);
}

export function setPicks(picks: number) {
  if (picks !== state.picks) set({ picks });
}
export function chooseEvent(id: string) {
  set({ prefs: { ...state.prefs, eventId: id } });
  if (!state.site?.sample) writeBoundEventId(id);
}

/**
 * Which Event's total to show. First match wins:
 *   1. the Event in the page's URL (/donate/<event>)
 *   2. the Event chosen in this tab
 *   3. the Event of the donation in progress, then the donate flow's own choice
 *   4. the only Event running
 * Otherwise null: the caller shows every Event, never a sum or a guess. A choice that is
 * no longer running does not match, so it falls through.
 */
export function useCurrentEvent(): { current: SiteEvent | null; pinned: boolean } {
  const { site, prefs } = useSyncExternalStore(subscribe, () => state);
  const withChannel = useMatch('/donate/:eventSlug/:channelSlug');
  const withEvent = useMatch('/donate/:eventSlug');
  const slug = withChannel?.params.eventSlug ?? withEvent?.params.eventSlug;
  const draftSlug = useOptionalDraftPledge()?.draft?.eventSlug;
  const events = site?.events ?? [];
  const bySlug = (s?: string | null) => (s ? events.find((e) => e.slug === s) : undefined);
  const byId = (id?: string | null) => (id ? events.find((e) => e.id === id) : undefined);
  const inUrl = bySlug(slug);
  return {
    current:
      inUrl ??
      byId(prefs.eventId) ??
      bySlug(draftSlug) ??
      byId(readBoundEventId()) ??
      (events.length === 1 ? events[0]! : null),
    pinned: !!inUrl,
  };
}
