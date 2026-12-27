import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  useDraftPledge,
  type DraftStep,
  type IncentiveCategory,
} from '../context/DraftPledgeContext';
import { getPublicEvent, getPublicEvents } from '../api/events';
import { lookupOwningEvent } from '../api/lookup';
import LoadingSpinner from '../components/LoadingSpinner';
import Modal from '../components/Modal';
import InfoTip from '../components/InfoTip';
import EventRaisedTotal from '../components/EventRaisedTotal';
import RewardList from '../components/incentives/RewardList';
import PollList from '../components/incentives/PollList';
import TargetList from '../components/incentives/TargetList';
import PledgeReview from '../components/PledgeReview';
import ProgressBar from '../components/ProgressBar';
import { sanitizeMoneyInput } from '../utils/money';
import { CATEGORY_DISPLAY, CATEGORY_NOUN } from '../lib/categoryWords';
import { siblingQuantity, stepperMax } from '../lib/rewardVariants';
import { readBoundEventId, writeBoundEventId } from '../lib/theme';
import { isPollOpen, sellableUnits } from '@dono/shared';
import type { LookupResult, PublicEvent } from '../types';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}
const TABS: IncentiveCategory[] = ['rewards', 'polls', 'targets'];
/** The pool each tab meters: the switcher is also the pool meter (#517). */
const POOL_TABS: { tab: IncentiveCategory; category: 'reward' | 'poll' | 'target' }[] = [
  { tab: 'rewards', category: 'reward' },
  { tab: 'polls', category: 'poll' },
  { tab: 'targets', category: 'target' },
];
/** Minimal theme display on the Event selection card; applying the theme is #402. */
const THEME_WORDS: Record<string, string> = { winter: 'Winter', summer: 'Summer' };
type LegacyTargetKind = 'channel' | 'reward' | 'poll' | 'target';
type LegacyTarget = { kind: LegacyTargetKind; id: string };

/** Donor-facing noun per legacy link target, for the stale-link notice (#400). */
const TARGET_NOUNS: Record<LegacyTargetKind, string> = {
  channel: 'stream',
  reward: CATEGORY_NOUN.reward,
  poll: CATEGORY_NOUN.poll,
  target: CATEGORY_NOUN.target,
};

/** The target a legacy donate link names: ?channel=, ?reward=, ?poll= or ?target=
 *  (#400). The pre-#510 ?goal= spelling is accepted as a deprecated alias. */
function legacyTarget(search: URLSearchParams): LegacyTarget | null {
  for (const kind of ['channel', 'reward', 'poll', 'target'] as const) {
    const id = search.get(kind) ?? (kind === 'target' ? search.get('goal') : null);
    if (id) return { kind, id };
  }
  return null;
}

/**
 * Pinned donate URL (#400): /donate/<event-slug>[/<channel-slug>]. The legacy
 * ?channel= choice moves into the path; selection params ride along.
 */
function pinnedDonateUrl(
  eventSlug: string,
  channelSlug: string | null,
  search: URLSearchParams,
  hash: string,
) {
  const query = new URLSearchParams(search);
  query.delete('channel');
  const qs = query.toString();
  return `/donate/${eventSlug}${channelSlug ? `/${channelSlug}` : ''}${qs ? `?${qs}` : ''}${hash}`;
}

type EntryResolution =
  | { phase: 'flow' }
  | { phase: 'loading' }
  | { phase: 'redirect'; to: string }
  | { phase: 'stale'; noun: string; event: LookupResult['event'] };

/** The donate step a history entry is stamped with (#576). */
function stepOfHistoryState(state: unknown): DraftStep | null {
  const value = (state as { donateStep?: unknown } | null)?.donateStep;
  return value === 'amount' || value === 'browse' || value === 'review' ? value : null;
}

/**
 * Resolves a legacy link to its Event (#400). An unknown target falls through
 * to the flow's own warnings; a target-less link pins the Event the session is
 * already bound to when it is still active, otherwise the sole active Event when
 * the choice is unambiguous.
 */
async function resolveLegacyEntry(
  target: LegacyTarget | null,
  search: URLSearchParams,
  hash: string,
): Promise<EntryResolution> {
  if (!target) {
    const sticky = readBoundEventId();
    const events = await getPublicEvents().catch(() => []);
    const bound =
      (sticky ? events.find((e) => e.id === sticky) : undefined) ??
      (events.length === 1 ? events[0] : undefined);
    return bound
      ? { phase: 'redirect', to: pinnedDonateUrl(bound.slug, null, search, hash) }
      : { phase: 'flow' };
  }
  const lookup = await lookupOwningEvent(target.kind, target.id).catch(() => null);
  if (!lookup) return { phase: 'flow' };
  if (!lookup.event.is_active)
    return { phase: 'stale', noun: TARGET_NOUNS[target.kind], event: lookup.event };
  if (target.kind !== 'channel')
    return { phase: 'redirect', to: pinnedDonateUrl(lookup.event.slug, null, search, hash) };
  // A channel pin needs the channel's own slug; a deactivated channel keeps
  // today's in-flow warning instead.
  const live = await getPublicEvent(lookup.event.slug).catch(() => null);
  const channel = live?.channels.find((c) => c.id === target.id);
  return channel
    ? { phase: 'redirect', to: pinnedDonateUrl(lookup.event.slug, channel.slug, search, hash) }
    : { phase: 'flow' };
}

/** Names a stale link's Event and offers the active one (#400). */
function StaleDonateLink({ noun, event }: { noun: string; event: LookupResult['event'] }) {
  const [activeEvents, setActiveEvents] = useState<PublicEvent[] | null>(null);
  useEffect(() => {
    let active = true;
    getPublicEvents()
      .then((events) => {
        if (active) setActiveEvents(events);
      })
      .catch(() => {
        if (active) setActiveEvents([]);
      });
    return () => {
      active = false;
    };
  }, []);
  return (
    <div className="max-w-3xl mx-auto p-8">
      <p role="status" className="font-data text-sm mb-4">
        That {noun} belongs to {event.name}, which is not open for donations.
      </p>
      <div className="flex flex-wrap gap-3">
        {(activeEvents ?? []).map((e) => (
          <Link key={e.id} to={`/donate/${e.slug}`} className="btrl-button">
            Donate to {e.name}
          </Link>
        ))}
        <Link to="/donate" className="btrl-button btrl-button-outline">
          Back to donations
        </Link>
      </div>
    </div>
  );
}

/**
 * The /donate and legacy /rewards, /polls, /targets entries (#400). A legacy
 * link resolves to its Event and replace-redirects to the pinned URL
 * /donate/<event-slug>[/<channel-slug>]; a target from a non-active Event is
 * named in a small notice that offers the active Event. Every donate URL is
 * this one route (#574): bare /donate and /donate/<event>/<channel> keep the
 * same component instance across a Stream pick, so the flow — and an amount
 * typed but not yet confirmed — survives the URL change.
 */
export function DonateEntry({ tab }: { tab?: IncentiveCategory }) {
  const location = useLocation();
  const { eventSlug } = useParams<{ eventSlug?: string }>();
  const { draft } = useDraftPledge();
  const search = useMemo(() => {
    const next = new URLSearchParams(location.search);
    if (tab) next.set('tab', tab);
    return next;
  }, [location.search, tab]);
  const target = useMemo(() => legacyTarget(search), [search]);
  const legacy = target !== null || search.toString() !== '';
  const [resolution, setResolution] = useState<EntryResolution>(() =>
    !draft?.pendingToken && legacy ? { phase: 'loading' } : { phase: 'flow' },
  );
  /** Pending FIRST: a page that hosted a pending pledge never redirects away from its outcome. */
  const sawPending = useRef(false);

  useEffect(() => {
    if (draft?.pendingToken) sawPending.current = true;
    // A pinned URL is already resolved: no legacy lookups or redirects there.
    if (eventSlug || sawPending.current || !legacy) {
      setResolution({ phase: 'flow' });
      return;
    }
    let active = true;
    setResolution({ phase: 'loading' });
    resolveLegacyEntry(target, search, location.hash).then((r) => {
      if (active) setResolution(r);
    });
    return () => {
      active = false;
    };
  }, [draft?.pendingToken, legacy, target, search, location.hash, eventSlug]);

  // A pinned URL hosts the flow directly; only the bare entry runs the legacy
  // resolution above (#400).
  if (eventSlug) return <DonateFlow />;

  if (resolution.phase === 'redirect') return <Navigate replace to={resolution.to} />;
  if (resolution.phase === 'stale')
    return <StaleDonateLink noun={resolution.noun} event={resolution.event} />;
  if (!draft?.pendingToken && resolution.phase === 'loading') return <LoadingSpinner />;
  return tab ? <Navigate replace to={`/donate?${search}${location.hash}`} /> : <DonateFlow />;
}

export default function DonateFlow() {
  const flow = useDraftPledge();
  const {
    draft,
    pending,
    paymentChecking,
    plan,
    busy,
    loading,
    channels,
    selectedChannelId,
    rewards,
    polls,
    targets,
    selections,
    refreshEditable,
    success,
    acknowledgeSuccess,
  } = flow;
  const [confirmation, setConfirmation] = useState<NonNullable<typeof success>['receipt'] | null>(
    null,
  );
  /** Uncommitted poll edits staged in PollList (#76); leaving the polls tab discards them. */
  const [pollEditsStaged, setPollEditsStaged] = useState(false);
  /** "Unsaved poll edits" confirmation before Review → discards staged edits (#80 D8). */
  const [confirmReview, setConfirmReview] = useState(false);
  /** Pinned sticky pool bar (#574): the sentinel above the bar crosses the top
   *  edge of the viewport exactly when the bar sticks. */
  const [poolBarPinned, setPoolBarPinned] = useState(false);
  const [poolBarSentinel, setPoolBarSentinel] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!poolBarSentinel || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry) setPoolBarPinned(!entry.isIntersecting && entry.boundingClientRect.top < 0);
    });
    io.observe(poolBarSentinel);
    return () => io.disconnect();
  }, [poolBarSentinel]);
  const location = useLocation();
  const navigate = useNavigate();
  const { eventSlug, channelSlug } = useParams<{ eventSlug?: string; channelSlug?: string }>();
  const [amount, setAmount] = useState(draft ? (draft.amountCents / 100).toFixed(2) : '10');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkWarning, setLinkWarning] = useState<string | null>(null);
  const [slugEvent, setSlugEvent] = useState<PublicEvent | null>(null);
  /** A pinned URL whose Event is not open, held by a Channel-less draft: offer the Event choice. */
  const [deadSlug, setDeadSlug] = useState(false);
  /** Active Events for the /donate entry states (selection, direct bind, closed; #399)
   *  and for "Change event" on every donate URL (#403/#504). */
  const [entryEvents, setEntryEvents] = useState<PublicEvent[] | null>(null);
  const [pickedEventId, setPickedEventId] = useState<string | null>(null);
  /** "Change event" (#403) reopens the Event selection screen without touching the draft. */
  const [choosingEvent, setChoosingEvent] = useState(false);
  const consumedSelection = useRef('');
  const consumedTab = useRef('');
  /** The Channel the donor asked for in the picker; it moves into the URL once
   *  it is the flow's Channel — at once, or after a confirmed switch. */
  const pickIntent = useRef<string | null>(null);
  const amountCents = draft?.amountCents;
  /** Live remaining need per target, so the review models the target cap (#201). */
  const targetRemaining = Object.fromEntries(
    flow.targets.map((target) => [
      target.id,
      Math.max(0, target.target_cents - target.current_cents),
    ]),
  );
  const pendingToken = draft?.pendingToken;
  const draftChannelId = draft?.channelId;
  const hasDraft = draft !== null;
  const lastStep = draft?.lastStep;
  const step: DraftStep = lastStep ?? 'amount';
  const selectedTab = draft?.tab;
  /** The one Event this flow is bound to for its whole life in the session (#399). */
  const boundEvent = useMemo(() => {
    // The entry list already holds the Event of a pinned URL: falling back to
    // it keeps the flow mounted across the pin navigation (#574) instead of
    // blanking to a spinner while the same Event is fetched again.
    if (eventSlug) return slugEvent ?? entryEvents?.find((e) => e.slug === eventSlug) ?? null;
    if (!entryEvents) return null;
    const draftSlug = draft?.eventSlug ?? null;
    const draftChannel = draft?.channelId ?? null;
    const byDraft =
      (draftSlug ? entryEvents.find((e) => e.slug === draftSlug) : undefined) ??
      (draftChannel
        ? entryEvents.find((e) => e.channels.some((c) => c.id === draftChannel))
        : undefined);
    const picked = pickedEventId ? entryEvents.find((e) => e.id === pickedEventId) : undefined;
    const stickyId = readBoundEventId();
    const sticky = stickyId ? entryEvents.find((e) => e.id === stickyId) : undefined;
    return (
      byDraft ?? picked ?? sticky ?? (entryEvents.length === 1 ? entryEvents[0] : null) ?? null
    );
  }, [eventSlug, slugEvent, entryEvents, draft?.eventSlug, draft?.channelId, pickedEventId]);
  /** The bound Event's Channels only, in Event order (#399); donor labels are ordinals. */
  const eventChannels = useMemo(() => {
    if (!boundEvent) return [];
    const order = new Map(boundEvent.channels.map((c, i) => [c.id, i]));
    return channels
      .filter((c) => c.event_id === boundEvent.id)
      .sort(
        (a, b) =>
          (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
          (order.get(b.id) ?? Number.MAX_SAFE_INTEGER),
      );
  }, [channels, boundEvent]);
  /** Per category, something the donor can pick right now (#529): the empty-
   *  category glow must not fire for an empty list, for one where everything is
   *  sold out, closed or complete, or while the catalog is still loading (the
   *  lists are empty then). The rules are the incentive lists' own: RewardList's
   *  Add (active reward and variant, stock and caps leave room), PollList's rows
   *  (an open poll with a pickable option or its write-in) and TargetList's add
   *  row (active and not complete). Computed once here for both switchers. */
  const pickable = useMemo(
    () => ({
      reward: rewards.some(
        (r) =>
          r.is_active !== false &&
          sellableUnits(r).some(
            (u) =>
              u.variant?.is_active !== false &&
              stepperMax(r, u.variant, siblingQuantity(selections, r.id, u.variant?.id ?? null)) >
                0,
          ),
      ),
      poll: polls.some(
        (p) =>
          isPollOpen({ is_active: p.is_active !== false, ends_at: p.ends_at }) &&
          (p.options.some((o) => o.status !== 'REJECTED') || p.allow_custom_entries === true),
      ),
      target: targets.some((g) => g.is_active !== false && !g.is_complete),
    }),
    [rewards, polls, targets, selections],
  );

  useEffect(() => {
    if (success && !success.acknowledged && !loading && !linkError && !pendingToken) {
      setConfirmation(success.receipt);
      acknowledgeSuccess(success.receipt);
    }
  }, [success, acknowledgeSuccess, loading, linkError, pendingToken]);

  useEffect(() => {
    void refreshEditable();
  }, [refreshEditable]);
  useEffect(() => {
    if (amountCents !== undefined) setAmount((amountCents / 100).toFixed(2));
  }, [amountCents]);
  useEffect(() => {
    if (pendingToken || !eventSlug) {
      setSlugEvent(null);
      setLinkError(null);
      setDeadSlug(false);
      return;
    }
    let active = true;
    setLinkError(null);
    // A new slug (a "Change event" pick from a pinned URL, #504) shows nothing
    // of the old Event while the new one resolves.
    setSlugEvent((prev) => (prev && prev.slug !== eventSlug ? null : prev));
    getPublicEvent(eventSlug)
      .then((e) => {
        if (!active) return;
        setSlugEvent(e);
        setDeadSlug(false);
      })
      .catch(() => {
        if (active) {
          if (hasDraft && !draftChannelId) {
            setLinkWarning("That event isn't open for donations. Choose another stream.");
            setDeadSlug(true);
          } else setLinkError("That event isn't open for donations.");
        }
      });
    return () => {
      active = false;
    };
  }, [eventSlug, pendingToken, hasDraft, draftChannelId]);
  // A pinned URL binds (or rebinds) the flow to its Event for the session
  // (#400); the shared contract with #402 is the key and the event name.
  useEffect(() => {
    if (pendingToken || !slugEvent) return;
    writeBoundEventId(slugEvent.id);
  }, [slugEvent, pendingToken]);
  // /donate entry (#399): the active Events pick the selection screen, a direct
  // binding or the closed state. An unreadable list reads as closed. A dead
  // pinned URL offers the same choice, and every URL needs the list for
  // "Change event" (#504).
  useEffect(() => {
    if (pendingToken) return;
    let active = true;
    getPublicEvents()
      .then((events) => {
        if (active) setEntryEvents(events);
      })
      .catch(() => {
        if (active) setEntryEvents([]);
      });
    return () => {
      active = false;
    };
  }, [eventSlug, deadSlug, pendingToken]);
  useEffect(() => {
    if (draft?.pendingToken || busy || loading || !boundEvent) return;
    const params = new URLSearchParams(location.search);
    const key = `${location.pathname}${location.search}`;
    // The link resolves once per URL. A one-Stream Event additionally keeps
    // its Stream selected whenever the flow has none: a deleted draft drops
    // the selection, and with the amount step waiting for a Channel (#574)
    // the only Stream is selected again at once. The resolution below then
    // runs the same as at entry — a link naming a gone Channel keeps its
    // warning and the open picker.
    if (
      consumedSelection.current !== key ||
      (!flow.selectedChannelId && eventChannels.length === 1)
    ) {
      let target: string | undefined;
      if (eventSlug) {
        if (!slugEvent || slugEvent.slug !== eventSlug) return;
        target = channelSlug
          ? slugEvent.channels.find((c) => c.slug === channelSlug)?.id
          : slugEvent.channels.length === 1
            ? slugEvent.channels[0]?.id
            : // An event-level link shows the Stream choice rather than guessing (#400).
              undefined;
        if (channelSlug && !target) {
          consumedSelection.current = key;
          if (draft && !draft.channelId)
            setLinkWarning("That stream isn't open for donations. Choose another stream.");
          else setLinkError("That stream isn't open for donations.");
          return;
        }
      } else if (params.has('channel')) {
        target = eventChannels.find((c) => c.id === params.get('channel'))?.id;
        if (!target) setLinkWarning('That stream is no longer available.');
      } else {
        target =
          flow.rewards.find((r) => r.id === params.get('reward'))?.channel_id ??
          flow.polls.find((p) => p.id === params.get('poll'))?.channel_id ??
          flow.targets.find((g) => g.id === params.get('target'))?.channel_id ??
          // One Stream is no choice: when none is selected yet, it is
          // selected from the start, as on an Event link with a single Stream.
          // A link naming a Stream that is gone keeps its warning and the
          // open picker.
          (eventChannels.length === 1 && !flow.selectedChannelId
            ? eventChannels[0]?.id
            : undefined);
        // The no-click selection of the only Stream pins the URL on bare
        // /donate too (#574): bare /donate names no Event, so it is no link
        // to copy, while the pinned URL is the share link. A link-driven
        // selection keeps the URL its link pinned (#400), and so does a
        // hand-picked Event — its own entry URL is the link (#399/#400).
        if (target && !legacyTarget(params) && !pickedEventId) pickIntent.current = target;
      }
      if (target) {
        flow.selectChannel(target, eventSlug ? location.pathname : '/donate', eventSlug ?? null);
        // selectChannel drops the request while a catalog load is in flight
        // (#400): consume the link only once the selection is on, retrying
        // until then.
        if (flow.selectedChannelId !== target && !flow.pendingChannelId) return;
      }
      consumedSelection.current = key;
    }
    if (!flow.pendingChannelId) {
      const warning = flow.prefillFromLink(params);
      if (warning) setLinkWarning(warning);
      const tab =
        (params.get('tab') === 'goals' ? 'targets' : params.get('tab')) ??
        (params.has('poll')
          ? 'polls'
          : params.has('target') || params.has('goal')
            ? 'targets'
            : params.has('reward')
              ? 'rewards'
              : null);
      if (draft && tab && TABS.includes(tab as IncentiveCategory) && consumedTab.current !== key) {
        consumedTab.current = key;
        flow.setTab(tab as IncentiveCategory);
        if (params.has('tab') && !params.has('step') && draft.lastStep === 'review')
          flow.setStep('browse');
      }
    }
  }, [
    location.pathname,
    location.search,
    eventSlug,
    channelSlug,
    slugEvent,
    eventChannels,
    boundEvent,
    loading,
    busy,
    draft,
    pickedEventId,
    flow,
  ]);
  // The Stream the donor picks belongs in the URL (#400, #574): a refresh, a
  // bookmark and a copied link then carry the Channel, on bare /donate as on
  // /donate/<event>. `replace`, never `push` — Back must not walk through
  // every Stream pick — and nothing happens while a switch waits for its
  // confirmation, so the URL never names the Channel the donor is leaving.
  // Link-driven selections keep the URL their link pinned. The pick handler
  // calls this too: re-picking the Stream already in use changes no state, so
  // no effect run would ever consume the intent.
  const pinPickedChannel = useCallback(() => {
    const wanted = pickIntent.current;
    // Bare /donate names no slug Event: the bound Event supplies it (#574).
    const event = slugEvent ?? (eventSlug ? null : boundEvent);
    if (!wanted || !event || flow.pendingChannelId) return;
    if (selectedChannelId !== wanted) return;
    pickIntent.current = null;
    const picked = event.channels.find((c) => c.id === wanted);
    if (!picked || picked.slug === channelSlug) return;
    navigate(
      pinnedDonateUrl(event.slug, picked.slug, new URLSearchParams(location.search), location.hash),
      { replace: true },
    );
  }, [
    boundEvent,
    channelSlug,
    eventSlug,
    flow.pendingChannelId,
    location.hash,
    location.search,
    navigate,
    selectedChannelId,
    slugEvent,
  ]);
  useEffect(pinPickedChannel, [pinPickedChannel]);
  useEffect(() => {
    if (lastStep !== 'browse' || selectedTab !== 'polls') return;
    const pollId = new URLSearchParams(location.search).get('poll');
    if (!pollId) return;
    const timer = setTimeout(
      () =>
        document
          .getElementById(`poll-${pollId}`)
          ?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }),
      50,
    );
    return () => clearTimeout(timer);
  }, [lastStep, selectedTab, location.search]);

  /** Step history (#576): Back and Forward walk the amount, browse and review
   *  steps instead of leaving the flow. Every step change pushes a history
   *  entry stamped with that step in its state, so the URL never changes: the
   *  Stream pick keeps its deliberate `replace` (#574) and the per-URL link
   *  consumption above is untouched. A pop applies the step its entry is
   *  stamped with; an entry without one (a redirect or a Stream pick) is
   *  stamped with the step it lands on. */
  const seenEntry = useRef(location.key);
  useEffect(() => {
    const popped = seenEntry.current !== location.key;
    seenEntry.current = location.key;
    const entryStep = stepOfHistoryState(location.state);
    const here = {
      pathname: location.pathname,
      search: location.search,
      hash: location.hash,
    };
    const stamped = {
      ...(location.state && typeof location.state === 'object' ? location.state : {}),
      donateStep: step,
    };
    if (!entryStep) {
      // A redirect or a Stream pick replaced the entry under us: stamp it.
      navigate(here, { replace: true, state: stamped });
      return;
    }
    if (entryStep === step) return;
    if (popped) {
      // Back/Forward: show the step the entered entry names. Entering review
      // refreshes it like "Review →" does, so the pay button is never left
      // waiting for a "Refresh review" click.
      flow.setStep(entryStep);
      if (entryStep === 'review') void flow.review();
      return;
    }
    navigate(here, { state: stamped });
    // Deliberately [location, step] only: `flow` has a fresh identity on every
    // provider render, and a run between a push and its echo would push twice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location, step]);

  const errors = (
    <>
      {flow.error && (
        <p role="alert" className="font-data text-sm mb-4" style={{ color: 'var(--danger-text)' }}>
          {flow.error}
        </p>
      )}
      {flow.notices.map((notice, index) => (
        <p key={index} role="status" className="font-data text-sm text-d-yellow mb-2">
          {notice}
        </p>
      ))}
    </>
  );
  // Pending FIRST: no picker, draft fields, links, prices or repairs can edit this review.
  if (draft?.pendingToken)
    return (
      <div className="max-w-3xl mx-auto p-8">
        <h2 className="font-display text-3xl uppercase mb-4">
          Pending donation — read-only review
        </h2>
        {paymentChecking && <p role="status">Checking payment before loading your draft...</p>}
        {errors}
        {pending ? (
          <>
            <p className="font-data text-sm mb-4">
              {pending.payment_state === 'PAYMENT_REVIEW'
                ? 'Payment received as wallet credit. The original incentives were not fulfilled. This payment needs admin review.'
                : pending.payment_state === 'LEGACY_PAID'
                  ? 'Old-shape payment received as wallet credit. The original incentives were not fulfilled.'
                  : pending.payment_state === 'OPEN'
                    ? 'Continue the same checkout, or cancel it before editing or switching streams.'
                    : 'Payment status is not confirmed. Editing and new checkout are blocked.'}
            </p>
            {pending.format === 'POOLED' ? (
              <PledgeReview
                plan={pending.plan}
                readOnly
                commentPresent={!!pending.comment?.trim()}
                defaultTarget={flow.defaultTarget}
                defaultTargetChain={flow.defaultTargetChain}
                targetRemaining={targetRemaining}
              />
            ) : (
              <section aria-label="Legacy review">
                <p>Legacy donation — original items are read-only; no pooled donation amount.</p>
                {pending.items.map((item, index) => (
                  <p key={index} className="font-data text-sm">
                    {item.kind}: {item.target_id} — {fmt(item.amount_cents)}
                  </p>
                ))}
              </section>
            )}
            <p className="font-data mb-2">
              Stream: {pending.channel_name ?? pending.channel_id ?? 'unassigned'}
            </p>
            <p className="font-data mb-2">Display name: {pending.display_name || 'Anonymous'}</p>
            <p className="font-body mb-4">Message: {pending.comment || '(none)'}</p>
            {pending.can_continue && (
              <button
                className="btrl-button mr-3"
                disabled={busy}
                onClick={() => void flow.continuePayment()}
              >
                Continue to payment
              </button>
            )}
            {pending.format === 'POOLED' &&
              ['OPEN', 'READY', 'UNKNOWN'].includes(pending.payment_state) && (
                <button
                  className="btrl-button btrl-button-outline mr-3"
                  disabled={busy}
                  onClick={() => void flow.editPending()}
                >
                  Edit — cancel payment first
                </button>
              )}
          </>
        ) : null}
        <button
          className="btrl-button btrl-button-outline"
          disabled={busy || paymentChecking}
          onClick={() => void flow.checkPayment()}
        >
          Check payment
        </button>
      </div>
    );
  if (loading) return <LoadingSpinner />;
  if (linkError)
    return (
      <div className="max-w-3xl mx-auto p-8">
        <p role="alert">{linkError}</p>
        <Link to="/donate" className="btrl-button">
          Back to donations
        </Link>
      </div>
    );
  // A pinned URL shows nothing until its Event resolves: no controls that act
  // without a bound Event (#400).
  if (eventSlug && !boundEvent && !linkWarning) return <LoadingSpinner />;

  if (deadSlug || choosingEvent || (!eventSlug && !boundEvent)) {
    if (entryEvents === null) return <LoadingSpinner />;
    const warning = deadSlug && linkWarning && (
      <p role="status" className="font-data text-d-yellow mb-4">
        {linkWarning}
      </p>
    );
    if (entryEvents.length === 0)
      return (
        <div className="max-w-3xl mx-auto p-8">
          {warning}
          <p className="font-body">No event is open for donations right now.</p>
        </div>
      );
    return (
      <div className="max-w-3xl mx-auto p-8">
        {warning}
        <h2 className="font-display text-2xl mb-4">Choose an event to donate to</h2>
        <div className="flex flex-col gap-4">
          {entryEvents.map((e) => (
            <button
              key={e.id}
              className="btrl-panel p-4 text-left"
              onClick={() => {
                if (deadSlug) {
                  // A dead pinned URL moves to the picked Event's pinned URL (#400).
                  setDeadSlug(false);
                  setLinkWarning(null);
                  navigate(`/donate/${e.slug}`);
                  return;
                }
                // Event switch (#403): a different Event drops the old draft's
                // Channel and every selection with one notice; the amount and
                // donor identity carry over. Re-picking the same Event is no switch.
                // A refused switch (an operation in flight) keeps the old Event
                // and never navigates.
                if (boundEvent && boundEvent.id !== e.id && !flow.switchEvent(boundEvent.name))
                  return;
                setChoosingEvent(false);
                // A pinned URL already names the re-picked Event (and maybe its
                // Channel): nothing changes (#504).
                if (eventSlug && boundEvent?.id === e.id) return;
                setPickedEventId(e.id);
                // A successful pick pins the URL to the picked Event (#399/#400),
                // keeping the query (tab/amount). The pinned flow binds the
                // session on mount, so the pick itself does not write EVENT_KEY.
                navigate(`/donate/${e.slug}${location.search}`, { replace: true });
              }}
            >
              <span className="font-display text-xl block mb-1">{e.name}</span>
              {e.theme && THEME_WORDS[e.theme] && (
                <span className="font-data text-sm block mb-1">{THEME_WORDS[e.theme]}</span>
              )}
              <span className="font-body text-sm block">
                {e.channels.length} {e.channels.length === 1 ? 'stream' : 'streams'}
              </span>
              <EventRaisedTotal eventSlug={e.slug} announce={false} />
            </button>
          ))}
        </div>
      </div>
    );
  }

  const cents = Math.round(Number(amount) * 100);
  const validAmount =
    !!amount && Number.isSafeInteger(cents) && cents >= 100 && cents <= 2147483647;
  const over = !!plan && Object.values(plan.overage_cents).some((v) => v > 0);
  const tab = draft?.tab ?? 'rewards';
  const confirm = (next: 'browse' | 'review') => flow.confirmAmount(cents, next);
  return (
    <div className="max-w-3xl mx-auto p-8">
      {boundEvent && (
        <div className="flex flex-wrap items-baseline gap-3 mb-4">
          <h2 className="font-display text-2xl">{boundEvent.name}</h2>
          {(entryEvents?.length ?? 0) > 1 && (
            <button
              className="font-data text-sm text-d-yellow"
              disabled={busy}
              onClick={() => setChoosingEvent(true)}
            >
              Change event
            </button>
          )}
          <EventRaisedTotal eventSlug={boundEvent.slug} size="lg" />
        </div>
      )}
      {confirmation && confirmation === success?.receipt && (
        <p role="status" className="font-data text-d-yellow mb-4">
          Your {fmt(confirmation.amountCents)} donation went through.
        </p>
      )}
      {linkWarning && (
        <p role="status" className="font-data text-d-yellow mb-4">
          {linkWarning}
        </p>
      )}
      {errors}
      <div className="btrl-panel p-4 mb-6">
        <p className="font-mono text-sm tracking-widest uppercase text-d-yellow mb-2">Stream</p>
        {eventChannels.length === 0 ? (
          <p>No streams are open right now.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {eventChannels.map((c, index) => {
              // CONTEXT.md: the Channels of a live Event display as Stream 1, Stream 2, …
              const label = `Stream ${index + 1}`;
              return (
                <button
                  key={c.id}
                  disabled={busy}
                  onClick={() => {
                    pickIntent.current = c.id;
                    flow.selectChannel(c.id);
                    pinPickedChannel();
                  }}
                  className="font-data font-bold text-sm uppercase px-4 py-2 rounded-sm"
                  style={{
                    background: selectedChannelId === c.id ? 'var(--accent)' : 'var(--border)',
                    // The CTA ink on the accent fill, not literal black: black
                    // is only 3.6:1 on the winter light accent (#529, #574).
                    color: selectedChannelId === c.id ? 'var(--cta-text)' : undefined,
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}
        {!selectedChannelId && (
          <p className="font-body text-sm mt-2">Choose a stream before continuing.</p>
        )}
      </div>
      {flow.pendingChannelId && (
        <Modal title="Switch stream?" onClose={flow.cancelChannelSwitch}>
          <p className="font-body text-sm mb-4">
            Switching removes your current stream's selections. Shared selections and your donation
            amount stay.
          </p>
          <button
            className="btrl-button btrl-button-outline mr-3"
            onClick={() => {
              // A cancelled switch leaves the URL on the Channel the donor keeps.
              pickIntent.current = null;
              flow.cancelChannelSwitch();
            }}
          >
            Cancel
          </button>
          <button className="btrl-button" onClick={flow.confirmChannelSwitch}>
            Switch &amp; clear those items
          </button>
        </Modal>
      )}
      {confirmReview && (
        <Modal title="Unsaved poll edits" onClose={() => setConfirmReview(false)}>
          <p className="font-body text-sm mb-4">
            Reviewing now discards the amounts you typed but haven't confirmed.
          </p>
          <button
            className="btrl-button btrl-button-outline mr-3"
            onClick={() => setConfirmReview(false)}
          >
            Go back
          </button>
          <button
            className="btrl-button"
            onClick={() => {
              setConfirmReview(false);
              void flow.review();
            }}
          >
            Discard and review
          </button>
        </Modal>
      )}
      {/* The amount step waits for a Channel (#574): both exits need one, and
          a one-Stream Event selects it at once, so the panel is not missed. */}
      {step === 'amount' && selectedChannelId ? (
        <div className="btrl-panel p-6">
          <h2 className="font-mono text-sm tracking-widest uppercase text-d-yellow mb-2">
            1 · How much?
          </h2>
          <p className="font-body text-sm text-off-white/60 mb-4">
            Your donation counts in full toward rewards, and polls, and targets.
          </p>
          {/* Below sm, four equal columns with tight side padding: at 375px the 18px text
              and the default 20px padding ran the $50 button past the panel edge. */}
          <div className="grid grid-cols-4 gap-2 mb-4 sm:flex">
            {[5, 10, 25, 50].map((value) => {
              const selected = validAmount && cents === value * 100;
              return (
                <button
                  key={value}
                  aria-pressed={selected}
                  className={`btrl-button btrl-button-outline max-sm:px-2${selected ? ' btrl-button-accent' : ''}`}
                  onClick={() => setAmount(String(value))}
                >
                  ${value}
                </button>
              );
            })}
          </div>
          <label className="font-data text-sm">
            Donation amount ($)
            <input
              aria-label="Donation amount ($)"
              type="number"
              min="1"
              step="0.01"
              className="block w-full px-3 py-2 mt-1"
              value={amount}
              onChange={(e) => setAmount(sanitizeMoneyInput(e.target.value))}
            />
          </label>
          {!validAmount && (
            <p className="font-data text-sm mt-2" role="alert">
              Minimum donation amount is $1.00.
            </p>
          )}
          <div className="flex flex-wrap gap-3 mt-6">
            {/* Below sm both calls to action drop to 16px text and 12px side padding, so
                "Just donate $100.00 + message" stays on one line at 375px. */}
            <button
              className="btrl-button max-sm:px-3 max-sm:text-sm"
              disabled={!validAmount || !selectedChannelId || busy}
              onClick={() => confirm('browse')}
            >
              Choose incentives →
            </button>
            <button
              className="btrl-button btrl-button-outline max-sm:px-3 max-sm:text-sm"
              disabled={!validAmount || !selectedChannelId || busy}
              onClick={() => confirm('review')}
            >
              Just donate {validAmount ? fmt(cents) : ''} + message
            </button>
          </div>
        </div>
      ) : step === 'browse' ? (
        <>
          {/* The sentinel above the bar crosses the top edge of the viewport
              exactly when the bar sticks: that is "pinned" (#574). */}
          <div ref={setPoolBarSentinel} className="h-px" aria-hidden="true" />
          <div
            className={`sticky top-0 z-30 p-3 mb-4${
              poolBarPinned
                ? // Same 1px border, transparent: the box keeps its size at the
                  // shrink, so nothing below jumps (#574).
                  ' border border-transparent'
                : ' btrl-panel-dark shadow-lg'
            }`}
            style={{ background: poolBarPinned ? 'transparent' : 'var(--bg)' }}
          >
            {/* The full bar keeps its space in the flow while the compact form
                overlays it (#574): the wrapper's height never changes at the
                shrink, so nothing below jumps or flickers. Hidden wholesale,
                so the compact form's controls are the only tab stops. */}
            <div
              data-testid="pool-bar"
              style={{ visibility: poolBarPinned ? 'hidden' : undefined }}
            >
              {/* The two actions share the first row and the category switcher
                takes the row below: its buttons carry their own pool usage, so
                the switcher is also the meter (#517). Equal thirds keep the
                columns stable from 320px up, where one shared row once
                squeezed the meters into ragged sub-100px columns (#510). */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  className="font-data text-d-yellow"
                  disabled={busy}
                  onClick={() => flow.setStep('amount')}
                >
                  Edit amount {fmt(draft!.amountCents)}
                </button>
                <button
                  className="btrl-button"
                  disabled={over || !plan || busy || !selectedChannelId}
                  onClick={() => {
                    // Staged poll edits are ephemeral and never enter the review (#76).
                    // Warn before discarding them (#80 D8).
                    if (pollEditsStaged) {
                      setConfirmReview(true);
                      return;
                    }
                    void flow.review();
                  }}
                >
                  Review →
                </button>
              </div>
              {/* One row switches category and shows that category's pool: the
                switch reads as buttons with aria-pressed, not a tablist, because
                each one now carries its own meter (a meter nested in a tab is
                presentational) (#517). The pool amounts stay in the accessible
                name, so the state is textual; "Pool" is internal vocabulary and
                stays out of donor copy and accessible names (#575). */}
              <div
                role="group"
                aria-label="Incentive categories"
                className="grid grid-cols-3 gap-2 mt-3 font-data text-sm"
              >
                {POOL_TABS.map(({ tab: tabKey, category }) => {
                  const used = plan?.usage_cents[category] ?? 0;
                  const selected = tab === tabKey;
                  const isOver = (plan?.overage_cents[category] ?? 0) > 0;
                  return (
                    <button
                      key={category}
                      type="button"
                      aria-pressed={selected}
                      className="flex flex-col min-w-0 px-2 py-2 rounded-sm"
                      style={{
                        // The over-budget state takes the web's warn tone (Deep
                        // Gold), not the fixed error red, so it sits beside the
                        // purple accents in every theme instead of clashing
                        // (#574). The warn tint grounds its text at WCAG AA in
                        // every theme (theme-contrast.test.ts), and the ink on
                        // the accent fill is the CTA ink — the #529 contrast
                        // finding, kept fixed.
                        background:
                          isOver && !selected
                            ? 'var(--warn-tint)'
                            : selected
                              ? 'var(--accent)'
                              : 'var(--border)',
                        color:
                          isOver && !selected
                            ? 'var(--warn-text)'
                            : selected
                              ? 'var(--cta-text)'
                              : undefined,
                      }}
                      onClick={() => flow.setTab(tabKey)}
                    >
                      <span className="font-bold truncate text-left">
                        {CATEGORY_DISPLAY[category]}
                        {/* Over budget is marked in the label, never signalled
                          by colour alone (#574). */}
                        {isOver && (
                          <>
                            {' '}
                            <span aria-hidden="true">!</span>
                          </>
                        )}
                      </span>
                      {/* Below sm a third of the row is too narrow for
                        "$used / $total" on one line, so the total takes its own
                        line in every tab; that keeps the bars on one row and
                        large amounts inside their own column (#515). */}
                      <span className="tabular-nums text-left">
                        <span className="whitespace-nowrap">{fmt(used)}</span>{' '}
                        <span className="whitespace-nowrap max-sm:block">
                          / {fmt(draft!.amountCents)}
                        </span>
                        {isOver && <span className="sr-only">, over budget</span>}
                      </span>
                      <ProgressBar
                        className="mt-1"
                        value={used}
                        max={draft!.amountCents}
                        animateOnChange={false}
                        // The selected tab's bar carries the accent; the others
                        // read muted, so all three pool states stay visible
                        // without switching (#517). Over budget takes the warn
                        // tone (#574).
                        fillColor={isOver ? 'var(--warn)' : selected ? undefined : 'var(--muted)'}
                        // An empty pool glows, so the pools the donor has not
                        // allocated to are the ones that catch the eye. The
                        // selected tab is already marked, nothing glows before
                        // the plan lands, and a category with nothing to pick
                        // right now stays dark (#517, #529).
                        emptyGlow={
                          !!plan && !loading && used === 0 && !selected && pickable[category]
                        }
                      />
                    </button>
                  );
                })}
              </div>
              {over && (
                <div
                  role="alert"
                  className="font-data text-sm mt-3"
                  style={{ color: 'var(--warn-text)' }}
                >
                  {(['reward', 'poll', 'target'] as const)
                    .filter((category) => plan!.overage_cents[category] > 0)
                    .map((category) => (
                      <p key={category}>
                        Your {CATEGORY_NOUN[category]} selections add up to{' '}
                        {fmt(plan!.usage_cents[category])}, more than your {fmt(draft!.amountCents)}{' '}
                        donation.
                      </p>
                    ))}
                  <button
                    className="btrl-button mt-2"
                    onClick={() =>
                      flow.confirmAmount(Math.max(...Object.values(plan!.usage_cents)), 'browse')
                    }
                  >
                    Raise my donation to {fmt(Math.max(...Object.values(plan!.usage_cents)))}
                  </button>
                </div>
              )}
            </div>
            {poolBarPinned && (
              <div
                data-testid="pool-bar-compact"
                className="absolute inset-x-0 top-0 flex items-center gap-1 px-1 py-1 btrl-panel-dark shadow-lg"
                style={{ background: 'var(--bg)' }}
              >
                {/* The same switcher compressed to one row (#574): each button
                    keeps its meter and its Pool state in the accessible name. */}
                <div
                  role="group"
                  aria-label="Incentive categories"
                  className="grid grid-cols-3 gap-1 flex-1 min-w-0 font-data"
                >
                  {POOL_TABS.map(({ tab: tabKey, category }) => {
                    const used = plan?.usage_cents[category] ?? 0;
                    const selected = tab === tabKey;
                    const isOver = (plan?.overage_cents[category] ?? 0) > 0;
                    return (
                      <button
                        key={category}
                        type="button"
                        aria-pressed={selected}
                        aria-label={`${CATEGORY_DISPLAY[category]} ${fmt(used)} / ${fmt(
                          draft!.amountCents,
                        )}${isOver ? ', over budget' : ''}`}
                        className="flex flex-col min-w-0 px-0.5 py-0.5 rounded-sm"
                        style={{
                          // The same over-budget treatment as the full switch:
                          // the web's warn tone on its tint, the CTA ink on the
                          // accent fill (#574, #529 stayed fixed).
                          background:
                            isOver && !selected
                              ? 'var(--warn-tint)'
                              : selected
                                ? 'var(--accent)'
                                : 'var(--border)',
                          color:
                            isOver && !selected
                              ? 'var(--warn-text)'
                              : selected
                                ? 'var(--cta-text)'
                                : undefined,
                        }}
                        onClick={() => flow.setTab(tabKey)}
                      >
                        <span className="flex items-center gap-1 text-sm font-bold">
                          <span className="truncate">{CATEGORY_DISPLAY[category]}</span>
                          {/* Obvious without relying on colour (#574). */}
                          {isOver && <span aria-hidden="true">!</span>}
                        </span>
                        <ProgressBar
                          className="mt-0.5"
                          value={used}
                          max={draft!.amountCents}
                          animateOnChange={false}
                          fillColor={isOver ? 'var(--warn)' : selected ? undefined : 'var(--muted)'}
                          emptyGlow={
                            !!plan && !loading && used === 0 && !selected && pickable[category]
                          }
                        />
                      </button>
                    );
                  })}
                </div>
                {/* One action slot: Review while every Pool fits, the one-click
                    raise while one does not — Review is disabled while over in
                    either form, and "Raise my donation" must stay reachable
                    from the pinned bar (#574). */}
                {over ? (
                  <button
                    className="btrl-button shrink-0 max-sm:w-28 px-1.5 sm:px-3 py-1 text-sm leading-tight"
                    aria-label={`Raise my donation to ${fmt(
                      Math.max(...Object.values(plan!.usage_cents)),
                    )}`}
                    disabled={busy}
                    onClick={() =>
                      flow.confirmAmount(Math.max(...Object.values(plan!.usage_cents)), 'browse')
                    }
                  >
                    {/* The label keeps its object at every width: a bare
                        "Raise" tells the donor nothing. Below sm it drops only
                        the amount and wraps inside a fixed slot (PRD-0003 §F2
                        words it "raise my donation"); the visible text stays a
                        prefix of the accessible name (name-in-name). */}
                    <span className="sm:hidden">Raise my donation</span>
                    <span className="hidden sm:inline">
                      Raise my donation to {fmt(Math.max(...Object.values(plan!.usage_cents)))}
                    </span>
                  </button>
                ) : (
                  <button
                    className="btrl-button shrink-0 px-1.5 sm:px-3 py-1 text-sm"
                    disabled={!plan || busy || !selectedChannelId}
                    onClick={() => {
                      // Staged poll edits are ephemeral and never enter the
                      // review (#76). Warn before discarding them (#80 D8).
                      if (pollEditsStaged) {
                        setConfirmReview(true);
                        return;
                      }
                      void flow.review();
                    }}
                  >
                    Review →
                  </button>
                )}
              </div>
            )}
          </div>
          {tab === 'rewards' ? (
            <RewardList eventSlug={boundEvent?.slug ?? ''} />
          ) : tab === 'polls' ? (
            <PollList eventSlug={boundEvent?.slug ?? ''} onStagedChange={setPollEditsStaged} />
          ) : (
            <TargetList eventSlug={boundEvent?.slug ?? ''} />
          )}
        </>
      ) : step === 'review' ? (
        <form
          className="btrl-panel p-6"
          onSubmit={(e) => {
            e.preventDefault();
            void flow.checkout();
          }}
        >
          <h2 className="font-mono text-sm tracking-widest uppercase text-d-yellow mb-4">
            3 · Review
          </h2>
          <button
            type="button"
            className="btrl-button btrl-button-outline mb-4"
            disabled={busy}
            onClick={() => flow.setStep('browse')}
          >
            Edit selections
          </button>
          <button
            type="button"
            className="btrl-button btrl-button-outline mb-4 ml-3"
            disabled={busy}
            onClick={() => flow.setStep('amount')}
          >
            Edit amount
          </button>
          {plan && (
            <PledgeReview
              plan={plan}
              selections={draft!.selections}
              commentPresent={!!draft!.comment.trim()}
              defaultTarget={flow.defaultTarget}
              defaultTargetChain={flow.defaultTargetChain}
              targetRemaining={targetRemaining}
              previewError={flow.previewError}
              onAutoOptOutChange={flow.setAutoOptOut}
            />
          )}
          {!plan || over ? (
            <p role="alert">
              Selections exceed the donation amount or are invalid. Edit selections or raise the
              amount before paying.
            </p>
          ) : null}
          <div className="block font-data text-sm mb-3">
            <label htmlFor="donate-email">Email address (required)</label>{' '}
            <InfoTip
              text="We use your email to identify your donation, take payment through Stripe, and send your donation email — the link in it unlocks your wallet. We never use it for marketing, never sell it, and share it only with Stripe."
              link={{ href: '/help#your-data-gdpr', label: 'More in Help' }}
            />
            <input
              id="donate-email"
              type="email"
              required
              aria-label="Email address (required)"
              className="block w-full px-3 py-2 mt-1"
              value={flow.email}
              disabled={busy}
              onChange={(e) => flow.setEmail(e.target.value)}
            />
          </div>
          <label className="block font-data text-sm mb-3">
            Display name (optional; empty = Anonymous)
            <input
              aria-label="Display name"
              className="block w-full px-3 py-2 mt-1"
              maxLength={60}
              value={draft!.displayName}
              disabled={busy}
              onChange={(e) => flow.setDisplayName(e.target.value)}
            />
          </label>
          <label className="block font-data text-sm mb-3">
            Message (optional; 500 characters maximum)
            <textarea
              aria-label="Message"
              className="block w-full px-3 py-2 mt-1"
              rows={3}
              maxLength={500}
              value={draft!.comment}
              disabled={busy}
              onChange={(e) => flow.setComment(e.target.value)}
            />
          </label>
          <p className="font-mono text-sm mb-3">{draft!.comment.length}/500</p>
          {!flow.reviewReady && !busy && (
            <button
              type="button"
              className="btrl-button btrl-button-outline mb-3"
              onClick={() => void flow.review()}
            >
              Refresh review
            </button>
          )}
          {flow.corrected && (
            <button type="button" className="btrl-button mb-3" onClick={flow.confirmCorrected}>
              Confirm corrected review
            </button>
          )}
          {/* Name the Event where the money is committed; the button stays amount-only (#401). */}
          {boundEvent && (
            <p className="font-data text-sm mb-3">
              You are donating to <strong>{boundEvent.name}</strong>
              {eventChannels.map((c, index) =>
                c.id === selectedChannelId ? ` — Stream ${index + 1}` : null,
              )}
            </p>
          )}
          <button
            type="submit"
            className="btrl-button w-full"
            disabled={
              busy || !flow.reviewReady || !plan || over || flow.corrected || !selectedChannelId
            }
          >
            {busy
              ? 'Checking review...'
              : `Confirm & donate ${fmt(plan?.new_money_cents ?? 0)}${plan?.requires_shipping ? ' + shipping' : ''}`}
          </button>
        </form>
      ) : null}
    </div>
  );
}
