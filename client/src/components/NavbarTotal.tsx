// The total raised, in the navbar of every donor page (#581). Always one
// Event's money total with that Event's name — never a sum across Events
// (decisions 2-4). The figure itself is `EventRaisedTotal`; this component
// decides WHICH Event, and carries the multi-Event display (decisions 3, 8)
// and the navbar Event switch (decision 9). Staff shells render the plain
// `Navbar` and never this.

import { useEffect, useRef, useState } from 'react';
import { useLocation, useMatch, useNavigate } from 'react-router-dom';
import { getPublicEvents } from '../api/events';
import { useOptionalDraftPledge } from '../context/DraftPledgeContext';
import {
  resolveNavbarEvent,
  useBoundEventId,
  useReceiptEvent,
  type NavbarEvent,
} from '../lib/navbarEvent';
import { writeBoundEventId } from '../lib/theme';
import type { PublicEvent } from '../types';
import EventRaisedTotal from './EventRaisedTotal';
import Modal from './Modal';

/** The donate flow's routes (#576): `/`, `/donate...` and the tab aliases. */
function isDonateFlow(pathname: string): boolean {
  return (
    pathname === '/' ||
    pathname.startsWith('/donate') ||
    ['/rewards', '/polls', '/targets', '/goals'].includes(pathname)
  );
}

export default function NavbarTotal() {
  const [events, setEvents] = useState<PublicEvent[] | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  /** A phone's scrolled-to sticky row: the total shows much smaller. */
  const [compact, setCompact] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<PublicEvent | null>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const draftFlow = useOptionalDraftPledge();
  const draft = draftFlow?.draft ?? null;
  const receipt = useReceiptEvent();
  const boundEventId = useBoundEventId();
  const receiptRoute = useMatch('/pledge/:token');
  const withChannel = useMatch('/donate/:eventSlug/:channelSlug');
  const withEvent = useMatch('/donate/:eventSlug');
  const urlSlug = withChannel?.params.eventSlug ?? withEvent?.params.eventSlug ?? null;

  useEffect(() => {
    let active = true;
    getPublicEvents()
      .then((list) => {
        if (active) setEvents(list);
      })
      .catch(() => {
        if (active) setEvents([]);
      });
    return () => {
      active = false;
    };
  }, []);

  // The open menu closes on an outside press or Escape (as the #576 prototype).
  useEffect(() => {
    if (!menuOpen) return;
    const outside = (e: MouseEvent) => {
      if (!menuBox.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('mousedown', outside);
    window.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', outside);
      window.removeEventListener('keydown', escape);
    };
  }, [menuOpen]);

  // On a phone the navbar keeps only the total's row once the links row (56px,
  // `top-[-56px]` in Navbar) has scrolled off above it. While that row is
  // pinned at the window top the total goes much smaller — the row's own
  // window top says which it is (0 pinned, positive still under the links
  // row). Measured after every render too: the row appears only when the
  // Events load, and a restored scroll position must not wait for a scroll
  // event. The row keeps its 52px: it is the tap target, and --nav-bottom
  // (index.css) counts on it.
  useEffect(() => {
    const sync = () => setCompact((menuBox.current?.getBoundingClientRect().top ?? 1) <= 0);
    sync();
    window.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    return () => {
      window.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
    };
  });

  // A receipt shows its own Event once the pledge resolves; until then (and on
  // a receipt whose pledge has no Event) the navbar shows no total there.
  if (receiptRoute && !receipt) return null;
  if (events === null) return null;

  const { current, pinned } = resolveNavbarEvent({
    activeEvents: events,
    receiptEvent: receipt,
    urlEventSlug: urlSlug,
    boundEventId,
    draftEventSlug: draft?.eventSlug ?? null,
    draftChannelId: draft?.channelId ?? null,
  });
  const picks = draft?.selections.length ?? 0;
  // Switching is locked while a payment is pending (decision 9).
  const locked = !!draft?.pendingToken;
  const inFlow = isDonateFlow(location.pathname);
  // The navbar switch is only outside the donate flow (decision 9); the URL's
  // or the receipt's own Event is never switchable either.
  const switchable = !!current && !inFlow && !pinned && events.length > 1 && !locked;

  /** Choose an Event: warn first when picks would be dropped (decision 9). */
  const requestChoose = (e: PublicEvent) => {
    if (locked) return;
    if (e.id === current?.id) {
      setMenuOpen(false);
      return;
    }
    if (picks > 0) {
      setMenuOpen(false);
      setPendingSwitch(e);
      return;
    }
    commit(e);
  };
  const commit = (e: PublicEvent) => {
    setMenuOpen(false);
    // A refused switch (a pending pledge or an operation in flight) keeps the
    // old Event; a confirmed one drops the picks and keeps the amount (#403).
    if (draftFlow && !draftFlow.switchEvent(current?.name ?? '')) return;
    writeBoundEventId(e.id);
    // Inside the flow a choice pins the donate URL, as its own "Change event".
    if (inFlow) navigate(`/donate/${e.slug}${location.search}`, { replace: true });
  };

  const figure = (event: NavbarEvent, announce: boolean) => (
    <EventRaisedTotal eventSlug={event.slug} variant="nav" announce={announce} compact={compact} />
  );

  // "raised at NAME" beside the figure; both shrink together when compact.
  const raisedAt = current && (
    <span
      className={`min-w-0 font-body ${compact ? 'text-xs' : 'text-sm'} leading-tight text-left`}
    >
      <span className="block">raised at</span>
      <span className="block font-bold truncate">{current.name}</span>
    </span>
  );

  // Nothing chosen and several active: the first two Events with their own
  // totals, then a "+N" menu with the rest (decision 8). Totals are never
  // added together (decision 3).
  const rest = events.slice(2);

  return (
    <div
      ref={menuBox}
      data-testid="nav-total"
      className="nav-total relative flex items-center justify-center gap-4 max-lg:order-last max-lg:basis-full max-lg:h-[52px] min-w-0 lg:ml-auto lg:-my-0.5"
    >
      {current ? (
        switchable ? (
          <button
            type="button"
            className="flex items-center gap-2.5 min-w-0 min-h-[44px]"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
          >
            {figure(current, true)}
            {raisedAt}
            <span aria-hidden="true" className="text-sm shrink-0" style={{ color: 'var(--link)' }}>
              ▾
            </span>
            <span className="sr-only">Change event</span>
          </button>
        ) : (
          <p className="flex items-center gap-2.5 min-w-0">
            {figure(current, true)}
            {raisedAt}
          </p>
        )
      ) : events.length > 1 ? (
        <>
          {events.slice(0, 2).map((e) => (
            <button
              key={e.id}
              type="button"
              disabled={locked}
              className="min-w-0 max-lg:flex-1 min-h-[44px] text-left leading-tight lg:flex lg:items-center lg:gap-2"
              onClick={() => requestChoose(e)}
            >
              {figure(e, false)}
              <span className={`block font-body ${compact ? 'text-xs' : 'text-sm'} truncate`}>
                {e.name}
              </span>
              <span className="sr-only">Choose this event</span>
            </button>
          ))}
          {rest.length > 0 && (
            <button
              type="button"
              className="shrink-0 min-h-[44px] flex items-center gap-1 font-data font-bold text-sm"
              aria-expanded={menuOpen}
              aria-label={`All ${events.length} events`}
              onClick={() => setMenuOpen((v) => !v)}
            >
              +{rest.length}{' '}
              <span aria-hidden="true" className="text-sm" style={{ color: 'var(--link)' }}>
                ▾
              </span>
            </button>
          )}
        </>
      ) : null}
      {menuOpen && (current ? events : rest).length > 0 && (
        <div
          className="absolute top-full right-0 max-lg:left-0 lg:w-[360px] lg:mt-2 p-2 z-50 rounded-sm"
          style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)' }}
        >
          <p className="px-2 py-1 font-body text-sm">
            Choose the event you want to follow and donate to.
          </p>
          {(current ? events : rest).map((e) => {
            const on = e.id === current?.id;
            return (
              <button
                key={e.id}
                type="button"
                disabled={locked}
                aria-pressed={on}
                className="w-full min-h-[48px] px-2 flex items-center justify-between gap-3 rounded-sm text-left"
                style={{ background: on ? 'var(--border)' : undefined }}
                onClick={() => requestChoose(e)}
              >
                <span className="min-w-0 truncate font-data font-bold text-sm">
                  {on && '✓ '}
                  {e.name}
                </span>
                {figure(e, false)}
              </button>
            );
          })}
        </div>
      )}
      {pendingSwitch && (
        <Modal title="Switch event?" onClose={() => setPendingSwitch(null)}>
          <p className="font-body text-sm mb-4">
            {current
              ? `Switching to ${pendingSwitch.name} removes your picks from ${current.name}. Your donation amount stays.`
              : `Changing the event removes the ${picks === 1 ? 'incentive' : `${picks} incentives`} you picked. Your amount stays.`}
          </p>
          <button
            className="btrl-button btrl-button-outline mr-3"
            onClick={() => setPendingSwitch(null)}
          >
            Cancel
          </button>
          <button
            className="btrl-button"
            onClick={() => {
              const e = pendingSwitch;
              setPendingSwitch(null);
              commit(e);
            }}
          >
            Switch &amp; clear those picks
          </button>
        </Modal>
      )}
    </div>
  );
}
