// Which Event's total the navbar shows (#581). The total is always one
// Event's, always names that Event and is never added across Events (#581
// decisions 2-4). The rule lives here as a pure function so the ordering is
// testable; the two React helpers around it are the tab's Event binding
// (#399) and the receipt pin (decision 4).

import { useEffect, useState, useSyncExternalStore } from 'react';
import type { PublicEvent } from '../types';
import { readBoundEventId, BOUND_EVENT_CHANGE } from './theme';

/** The Event facts the navbar total needs: a name to show and a slug to read.
 *  `id` is known for active Events; a receipt pin carries name and slug only. */
export interface NavbarEvent {
  id?: string;
  name: string;
  slug: string;
}

// ─── Receipt pin (#581 decision 4) ───
// The receipt page shows the Event its donation went to, even when another
// Event is active or none is (decision 6). PledgeReturn sets the pin while it
// is mounted; the page owns it, so no provider plumbing is needed.

let receiptEvent: NavbarEvent | null = null;
const receiptListeners = new Set<() => void>();

/** Pin (or clear) the receipt's own Event for the navbar total. */
export function setReceiptEvent(event: NavbarEvent | null): void {
  receiptEvent = event;
  receiptListeners.forEach((listener) => listener());
}

/** The receipt's own Event while a receipt page is mounted; else null. */
export function useReceiptEvent(): NavbarEvent | null {
  return useSyncExternalStore(
    (listener) => {
      receiptListeners.add(listener);
      return () => receiptListeners.delete(listener);
    },
    () => receiptEvent,
  );
}

/** The Event this tab is bound to (#399), live as `BOUND_EVENT_CHANGE` fires. */
export function useBoundEventId(): string | null {
  const [id, setId] = useState<string | null>(readBoundEventId);
  useEffect(() => {
    const onChange = () => setId(readBoundEventId());
    window.addEventListener(BOUND_EVENT_CHANGE, onChange);
    return () => window.removeEventListener(BOUND_EVENT_CHANGE, onChange);
  }, []);
  return id;
}

export interface NavbarEventResolution {
  /** The Event whose total the navbar shows; null shows every active Event. */
  current: NavbarEvent | null;
  /** True when this page fixes its Event (the URL or a receipt): never switchable. */
  pinned: boolean;
}

/**
 * Which Event's total the navbar shows (#581). First match wins:
 *   1. the receipt's own Event (decision 4 — the donation's Event, ended or not)
 *   2. the Event in the URL (`/donate/<event>`, decision 2.1)
 *   3. the Event chosen in this tab (decision 2.2)
 *   4. the Event of a donation in progress (decision 2.3)
 *   5. the only active Event (decision 2.4)
 * Otherwise `current` is null and the navbar shows every active Event with its
 * own total (decisions 3 and 8) — totals are never added together. A URL,
 * binding or draft that names an Event that is no longer active does not match
 * and falls through; only the receipt pin may name an ended Event.
 */
export function resolveNavbarEvent(args: {
  activeEvents: readonly PublicEvent[];
  receiptEvent: NavbarEvent | null;
  urlEventSlug: string | null;
  boundEventId: string | null;
  draftEventSlug: string | null;
  draftChannelId: string | null;
}): NavbarEventResolution {
  const { activeEvents, receiptEvent: receipt } = args;
  if (receipt) return { current: receipt, pinned: true };
  const bySlug = (slug: string | null) =>
    slug ? activeEvents.find((event) => event.slug === slug) : undefined;
  const inUrl = bySlug(args.urlEventSlug);
  if (inUrl) return { current: inUrl, pinned: true };
  const chosen = args.boundEventId
    ? activeEvents.find((event) => event.id === args.boundEventId)
    : undefined;
  if (chosen) return { current: chosen, pinned: false };
  const draftEvent =
    bySlug(args.draftEventSlug) ??
    (args.draftChannelId
      ? activeEvents.find((event) => event.channels.some((c) => c.id === args.draftChannelId))
      : undefined);
  if (draftEvent) return { current: draftEvent, pinned: false };
  return {
    current: activeEvents.length === 1 ? (activeEvents[0] ?? null) : null,
    pinned: false,
  };
}
