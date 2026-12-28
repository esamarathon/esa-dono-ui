import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useNavigationType,
  useParams,
} from 'react-router-dom';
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
import { AlertIcon } from '../components/icons';
import EventRaisedTotal from '../components/EventRaisedTotal';
import RewardList from '../components/incentives/RewardList';
import PollList from '../components/incentives/PollList';
import TargetList from '../components/incentives/TargetList';
import RewardDialog from '../components/incentives/RewardDialog';
import PollDialog from '../components/incentives/PollDialog';
import TargetDialog from '../components/incentives/TargetDialog';
import { CategorySwitcher, useCategoryUsage } from '../components/incentives/CategorySwitcher';
import PledgeReview, { PledgeTotals, reviewBlocks } from '../components/PledgeReview';
import { DEFAULT_DONATION_CENTS } from '../config';
import { sanitizeMoneyInput } from '../utils/money';
import { CATEGORY_DISPLAY, CATEGORY_NOUN, CATEGORY_TABS } from '../lib/categoryWords';
import { emblemSrcFor, readBoundEventId, writeBoundEventId } from '../lib/theme';
import { useTheme } from '../context/ThemeContext';
import { useFeatureFlags } from '../context/FeatureFlagsContext';
import type { PoolCategory } from '@dono/shared';
import type { LookupResult, PublicEvent } from '../types';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}
const TABS: IncentiveCategory[] = ['rewards', 'polls', 'targets'];
/** The category one draft selection spends its Pool in (#517). */
function categoryOf(kind: string): PoolCategory {
  return kind === 'REWARD' ? 'reward' : kind === 'TARGET' ? 'target' : 'poll';
}
/** Tailwind's `lg`: room for the centred Stream picker. */
const DESKTOP = '(min-width: 1024px)';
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

/** The donate step a history entry is stamped with (#576). Two steps: donate and
 *  review (decision 11); entries stamped before that read as donate. */
function stepOfHistoryState(state: unknown): DraftStep | null {
  const value = (state as { donateStep?: unknown } | null)?.donateStep;
  if (value === 'review') return 'review';
  return value === 'donate' || value === 'amount' || value === 'browse' ? 'donate' : null;
}

/** One incentive whose dialog is open. It lives in the history entry, so browser
 *  Back closes the dialog. */
interface OpenIncentive {
  category: PoolCategory;
  id: string;
}
function openIncentiveOf(state: unknown): OpenIncentive | null {
  return (state as { incentive?: OpenIncentive } | null)?.incentive ?? null;
}
/** The incentive a donate link names (#400). */
function linkedIncentive(params: URLSearchParams): OpenIncentive | null {
  const target = legacyTarget(params);
  return target && target.kind !== 'channel' ? { category: target.kind, id: target.id } : null;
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
    selections,
    refreshEditable,
    success,
    acknowledgeSuccess,
  } = flow;
  const { resolved, season } = useTheme();
  const { flags } = useFeatureFlags();
  const [confirmation, setConfirmation] = useState<NonNullable<typeof success>['receipt'] | null>(
    null,
  );
  /** The Event a confirmed switch moves to (#576 decision 7). */
  const [pendingEventSwitch, setPendingEventSwitch] = useState<PublicEvent | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const { eventSlug, channelSlug } = useParams<{ eventSlug?: string; channelSlug?: string }>();
  /** `touched`: the donor typed or picked this amount in the header, so mirror it
   *  to the draft once it lands (#576 decision 2). Untouched amounts never echo —
   *  a raise or a cross-tab edit writes the draft on its own. One state, so an
   *  effect that runs late never judges one amount by another's flag. */
  const [{ text: amount, touched: amountTouched }, setAmount] = useState(() => ({
    text: ((draft?.amountCents ?? DEFAULT_DONATION_CENTS) / 100).toFixed(draft ? 2 : 0),
    touched: false,
  }));
  /** A draft that existed and was deleted (sign-out, TTL) stays deleted: the
   *  donor must confirm an amount again (#576, F4 "Sign-out deletes the local
   *  draft only"). */
  const hadDraft = useRef(!!draft);
  if (draft) hadDraft.current = true;
  const setAmountInput = (text: string) => setAmount({ text, touched: true });
  const pickerRef = useRef<HTMLDivElement | null>(null);
  /** The Stream just picked, until the donor's next key or press. */
  const focusPicked = useRef<string | null>(null);
  const desktop = useDesktop();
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
  /** The entry that URL replaces: the new location renders a moment later. */
  const pinnedEntry = useRef('');
  /** "Choose a stream" focuses the picker (#576 decision 14). */
  const reviewHeading = useRef<HTMLHeadingElement | null>(null);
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
  /** Two steps: donate and review (#576 decision 11). A draft saved at the old
   *  amount or browse steps opens at donate. */
  const step: DraftStep = draft?.lastStep === 'review' ? 'review' : 'donate';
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

  const cents = Math.round(Number(amount) * 100);
  const validAmount =
    !!amount && Number.isSafeInteger(cents) && cents >= 100 && cents <= 2147483647;
  const over = !!plan && Object.values(plan.overage_cents).some((v) => v > 0);
  const tab = draft?.tab ?? CATEGORY_TABS[0]!.tab;
  /** One pick summary per category for the bottom bar (#576 decision 6). */
  const pickedText = (category: PoolCategory) => {
    const rows = selections.filter((i) => categoryOf(i.kind) === category);
    if (rows.length === 0) return 'nothing picked';
    if (rows.length === 1) return rows[0]!.label ?? '1 picked';
    return `${rows.length} picked`;
  };
  /** No Stream of the Event on screen is chosen: incentives, review and payment
   *  wait for the Stream choice (#576 decision 14). A Stream that belongs to
   *  another Event — a saved draft opened on this Event's page — is no choice
   *  here, or the donor would pay into the other Event. */
  const awaitingStream =
    !selectedChannelId ||
    // Before the catalog has loaded once, nothing says where the Stream belongs.
    (channels.length > 0 && !eventChannels.some((c) => c.id === selectedChannelId));
  /** Several Streams and none chosen: the picker is the one thing that stands
   *  out, and the amount waits, dimmed. An only Stream is selected on its own. */
  const choosingStream = awaitingStream && eventChannels.length > 1;
  /** The open Stream this URL names, by its slug, `?channel=` or an incentive
   *  that only one Stream has; the link effect below selects it, once per URL. */
  const linkParams = new URLSearchParams(location.search);
  const linkedStreamId = (
    channelSlug
      ? eventChannels.find((c) => c.slug === channelSlug)
      : eventChannels.find(
          (c) => c.id === (linkParams.get('channel') ?? flow.linkedChannelId(linkParams)),
        )
  )?.id;
  const linkConsumed = consumedSelection.current === `${location.pathname}${location.search}`;
  const raiseCents = plan ? Math.max(...Object.values(plan.usage_cents)) : 0;
  /** Why the donation amount is an error; each category counts on its own. */
  const overText =
    plan && over
      ? `You picked ${CATEGORY_TABS.filter(({ category }) => plan.overage_cents[category] > 0)
          .map(
            ({ category }) =>
              `${fmt(plan.usage_cents[category])} in ${CATEGORY_DISPLAY[category].toLowerCase()}`,
          )
          .join(
            ' and ',
          )}, but your donation is ${fmt(plan.pledge_amount_cents)}. Raise it to ${fmt(raiseCents)} or remove some picks.`
      : null;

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
    if (amountCents === undefined) return;
    // What the donor is typing wins over an echo of the draft it is about to
    // change, and an amount that parses to the same money ("12." for $12.00) is
    // never reformatted mid-typing (#576).
    setAmount((prev) =>
      prev.touched || Math.round(Number(prev.text) * 100) === amountCents
        ? prev
        : { text: (amountCents / 100).toFixed(2), touched: false },
    );
  }, [amountCents]);
  // The header amount row is the amount confirmation (#576 decision 2): the
  // draft carries it — created on the first amount on a Stream, and kept in
  // step with what the donor types. `edit` waits out a catalog refresh (#403),
  // so a refused write retries on the next render.
  useEffect(() => {
    if (step !== 'donate' || pendingToken || !selectedChannelId || busy) return;
    const settle = () =>
      setAmount((prev) =>
        prev.touched && prev.text === amount ? { ...prev, touched: false } : prev,
      );
    if (!validAmount) {
      if (!draft) return;
      // Nothing to confirm for an invalid input; the alert names the minimum.
      settle();
      return;
    }
    if (cents === (draft?.amountCents ?? null)) {
      settle();
      return;
    }
    // Untouched: only the first creation. Later changes come from the input
    // (touched) or from a raise, which calls confirmAmount itself.
    if (draft && !amountTouched) return;
    if (!draft && hadDraft.current && !amountTouched) return;
    // Never open a draft on a Stream the Event on screen does not offer.
    if (!draft && awaitingStream) return;
    flow.confirmAmount(cents, 'donate');
  }, [
    step,
    amount,
    amountTouched,
    cents,
    validAmount,
    draft,
    selectedChannelId,
    awaitingStream,
    pendingToken,
    busy,
    flow,
  ]);
  // The review names and charges the draft's Stream, so without one on this
  // Event the donor goes back to the donate step to pick it.
  const reviewWithoutStream =
    step === 'review' && awaitingStream && !!boundEvent && !loading && !busy && !pendingToken;
  useEffect(() => {
    if (reviewWithoutStream) flow.setStep('donate');
  }, [reviewWithoutStream, flow]);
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
  /** A Stream or Event pick replaces only the current history entry, so an
   *  older step entry can still name the previous one. Back and Forward move
   *  between steps, never between Streams: the entry takes the URL of the
   *  Stream in use, and the link effect below never sees the old one. */
  const flowUrl = useRef({
    pathname: location.pathname,
    search: location.search,
    hash: location.hash,
  });
  const flowEntry = useRef(location.key);
  const stalePop =
    navigationType === 'POP' &&
    flowEntry.current !== location.key &&
    stepOfHistoryState(location.state) !== null &&
    flowUrl.current.pathname !== location.pathname;
  useEffect(() => {
    if (stalePop) {
      navigate(flowUrl.current, { replace: true, state: location.state });
      return;
    }
    flowEntry.current = location.key;
    flowUrl.current = {
      pathname: location.pathname,
      search: location.search,
      hash: location.hash,
    };
  }, [stalePop, location, navigate]);
  useEffect(() => {
    if (stalePop || draft?.pendingToken || busy || loading || !boundEvent) return;
    const params = new URLSearchParams(location.search);
    const key = `${location.pathname}${location.search}`;
    // The link resolves once per URL. A one-Stream Event additionally keeps
    // its Stream selected whenever the flow has none: a deleted draft drops
    // the selection, and the only Stream is selected again at once (#576
    // decision 14). The resolution below then runs the same as at entry — a
    // link naming a gone Channel keeps its warning and the open picker.
    if (
      consumedSelection.current !== key ||
      (!flow.selectedChannelId && eventChannels.length === 1)
    ) {
      let target: string | undefined;
      if (eventSlug) {
        if (!slugEvent || slugEvent.slug !== eventSlug) return;
        // Only Streams that are open now: slugEvent is as old as the page, so
        // it can still list one that closed since (its slug included).
        const open = slugEvent.channels.filter(
          (c) => channels.length === 0 || eventChannels.some((e) => e.id === c.id),
        );
        target = channelSlug
          ? open.find((c) => c.slug === channelSlug)?.id
          : open.length === 1
            ? open[0]?.id
            : // An event-level link shows the Stream choice rather than guessing
              // (#400), unless it names an incentive only one Stream has.
              open.find((c) => c.id === flow.linkedChannelId(params))?.id;
        // The linked Stream closed while the page was open: the catalog repair
        // already asked the donor to choose, and the picker offers what is left.
        if (channelSlug && !target && consumedSelection.current === key) return;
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
          flow.linkedChannelId(params) ??
          // One Stream is no choice: when none is selected yet, it is
          // selected from the start, as on an Event link with a single Stream.
          // A link naming a Stream that is gone keeps its warning and the
          // open picker.
          (eventChannels.length === 1 && !flow.selectedChannelId
            ? eventChannels[0]?.id
            : undefined);
        // The no-click selection of the only Stream pins the URL on bare
        // /donate and / too (#574, #576): the pinned URL is the share link. A
        // link-driven selection keeps the URL its link pinned (#400), and so
        // does a hand-picked Event — its own entry URL is the link (#399/#400).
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
      const tabParam =
        (params.get('tab') === 'goals' ? 'targets' : params.get('tab')) ??
        (params.has('poll')
          ? 'polls'
          : params.has('target') || params.has('goal')
            ? 'targets'
            : params.has('reward')
              ? 'rewards'
              : null);
      if (
        draft &&
        tabParam &&
        TABS.includes(tabParam as IncentiveCategory) &&
        consumedTab.current !== key
      ) {
        consumedTab.current = key;
        flow.setTab(tabParam as IncentiveCategory);
        // A tab link opens the donate step, whatever step the draft saved.
        if (params.has('tab') && !params.has('step') && draft.lastStep === 'review')
          flow.setStep('donate');
      }
    }
  }, [
    location.pathname,
    location.search,
    eventSlug,
    channelSlug,
    slugEvent,
    channels,
    eventChannels,
    boundEvent,
    stalePop,
    loading,
    busy,
    draft,
    pickedEventId,
    flow,
  ]);
  /** The reopened review lays its donate entry first, then pushes itself. */
  const layingDonate = useRef(false);
  // The Stream the donor picks belongs in the URL (#400, #574): a refresh, a
  // bookmark and a copied link then carry the Channel, on bare /donate and /
  // as on /donate/<event>. `replace`, never `push` — Back must not walk through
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
    pinnedEntry.current = location.key;
    navigate(
      pinnedDonateUrl(event.slug, picked.slug, new URLSearchParams(location.search), location.hash),
      // The entry keeps its step stamp, but never one the page has just left: its
      // own entry may not be pushed yet, and an old stamp would undo the step.
      {
        replace: true,
        state:
          stepOfHistoryState(location.state) && !layingDonate.current
            ? { ...location.state, donateStep: step }
            : location.state,
      },
    );
  }, [
    boundEvent,
    channelSlug,
    eventSlug,
    flow.pendingChannelId,
    location.hash,
    location.key,
    location.search,
    location.state,
    navigate,
    selectedChannelId,
    slugEvent,
    step,
  ]);
  /** Opens an incentive's dialog as its own history entry. It is stamped here: a
   *  row pressed before this entry has its stamp would lose the dialog to it. */
  const openIncentive = (incentive: OpenIncentive) =>
    navigate(
      { pathname: location.pathname, search: location.search, hash: location.hash },
      { state: { ...location.state, donateStep: 'donate', incentive } },
    );
  const incentive = step === 'donate' ? openIncentiveOf(location.state) : null;
  /** Closing takes the dialog's history entry back, once per opened dialog. */
  const closing = useRef('');
  const closeIncentive = useCallback(() => {
    if (closing.current === location.key) return;
    closing.current = location.key;
    navigate(-1);
  }, [location.key, navigate]);
  useEffect(() => {
    closing.current = '';
  }, [location.key]);
  // A link opens the dialog of the incentive it names, once the donor is on that
  // incentive's Stream. It stands before the URL pin below: while a pick still
  // waits for its URL, the dialog waits too.
  const openedLink = useRef('');
  useEffect(() => {
    const linked = linkedIncentive(new URLSearchParams(location.search));
    const key = linked ? `${linked.category}:${linked.id}` : '';
    if (openIncentiveOf(location.state)) {
      // Reloaded with the dialog open: it opens by itself.
      openedLink.current = key;
      return;
    }
    if (
      !linked ||
      openedLink.current === key ||
      !draft ||
      step !== 'donate' ||
      stepOfHistoryState(location.state) !== 'donate' ||
      awaitingStream ||
      stalePop ||
      loading ||
      busy ||
      flow.pendingChannelId ||
      pickIntent.current ||
      pinnedEntry.current === location.key
    )
      return;
    const { rewards, polls, targets } = flow;
    if (
      !{ reward: rewards, poll: polls, target: targets }[linked.category].some(
        (i) => i.id === linked.id,
      )
    )
      return;
    openedLink.current = key;
    openIncentive(linked);
  });
  useEffect(pinPickedChannel, [pinPickedChannel]);
  // A saved draft opened on / or /donate already has its Stream: the URL becomes
  // that Stream's link, as after a pick (#576 decision 17).
  useEffect(() => {
    if (eventSlug || loading || pendingToken || pickedEventId || awaitingStream) return;
    if (legacyTarget(new URLSearchParams(location.search))) return;
    pickIntent.current = selectedChannelId;
    pinPickedChannel();
  }, [
    awaitingStream,
    eventSlug,
    loading,
    location.search,
    pendingToken,
    pickedEventId,
    pinPickedChannel,
    selectedChannelId,
  ]);
  useEffect(() => {
    if (step !== 'donate' || selectedTab !== 'polls') return;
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
  }, [step, selectedTab, location.search]);

  /** Scroll positions per history entry, so Back and Forward keep them (#576
   *  decision 11): the two steps have different heights, so the browser's own
   *  restoration cannot cover the step swap. */
  const scrollByEntry = useRef(new Map<string, number>());
  const donateScroll = useRef(0);
  const entryKey = useRef(location.key);
  const stepRef = useRef(step);
  entryKey.current = location.key;
  stepRef.current = step;
  useEffect(() => {
    const record = () => {
      const y = window.scrollY || 0;
      scrollByEntry.current.set(entryKey.current, y);
      if (stepRef.current === 'donate') donateScroll.current = y;
    };
    window.addEventListener('scroll', record, { passive: true });
    return () => window.removeEventListener('scroll', record);
  }, []);
  const restoreScroll = (y: number) => {
    setTimeout(() => {
      try {
        window.scrollTo(0, y);
      } catch {
        // jsdom has no scrolling; the restore is browser-only.
      }
    }, 0);
  };

  const reviewFromDonate = () => {
    donateScroll.current = window.scrollY || 0;
    if (draft) void flow.review();
    // The draft expired or was deleted while the page stayed open: this press
    // confirms the amount on screen again.
    else flow.confirmAmount(cents, 'review');
  };
  /** The raise action sets the input with the draft, so no echo races it. */
  const raise = (to: DraftStep) => {
    setAmount({ text: (raiseCents / 100).toFixed(2), touched: false });
    flow.confirmAmount(raiseCents, to);
  };

  /** Step history (#576, the #582 approach): each step is a history entry and
   *  the URL never changes. Two steps: donate and review (decision 11). A pop
   *  shows the step its entry is stamped with; an unstamped entry is stamped
   *  with the step it lands on. A review reopened from a saved draft gets a
   *  donate entry under it, so Back goes to the donate step instead of leaving
   *  the flow. */
  const seenEntry = useRef(location.key);
  const firstEntry = useRef(true);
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
      incentive: undefined,
      donateStep: step,
    };
    if (layingDonate.current) {
      // Second half of the reopened-review handover: push the review entry on
      // top of the donate entry just laid down.
      layingDonate.current = false;
      navigate(here, { state: { ...stamped, donateStep: 'review' } });
      return;
    }
    if (!entryStep) {
      if (firstEntry.current && step === 'review') {
        // A reopened review (#576 decision 11): replace this entry with the
        // donate step first (next run pushes the review), so Back goes to the
        // donate step instead of leaving the flow.
        firstEntry.current = false;
        layingDonate.current = true;
        navigate(here, { replace: true, state: { ...stamped, donateStep: 'donate' } });
        return;
      }
      // A redirect or a Stream pick replaced the entry under us: stamp it.
      firstEntry.current = false;
      navigate(here, { replace: true, state: stamped });
      return;
    }
    firstEntry.current = false;
    if (entryStep === step) return;
    if (popped) {
      if (entryStep === 'review') {
        // Back/Forward into review refreshes it like "Review" does, so the pay
        // button is never left waiting for a "Refresh review" click.
        flow.setStep('review');
        void flow.review();
      } else flow.setStep('donate');
      const y = scrollByEntry.current.get(location.key);
      if (y !== undefined) restoreScroll(y);
      else if (entryStep === 'donate') restoreScroll(donateScroll.current);
      return;
    }
    navigate(here, { state: stamped });
    // The review heading and the payment card come first: a button pressed far
    // down the incentives must not leave the donor below them.
    if (step === 'review') restoreScroll(0);
    // Deliberately [location, step] only: `flow` has a fresh identity on every
    // provider render, and a run between a push and its echo would push twice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location, step]);
  // A pick moves the picker into the header, and the refresh that follows disables
  // it for a moment; both drop the focus to the page. It goes back to the picked
  // Stream until the donor does something else.
  useEffect(() => {
    if (
      focusPicked.current &&
      focusPicked.current === selectedChannelId &&
      document.activeElement === document.body
    )
      pickerRef.current
        ?.querySelector<HTMLElement>('[aria-pressed="true"]:enabled')
        ?.focus({ preventScroll: true });
  });
  useEffect(() => {
    const release = () => {
      focusPicked.current = null;
    };
    document.addEventListener('pointerdown', release, true);
    document.addEventListener('keydown', release, true);
    return () => {
      document.removeEventListener('pointerdown', release, true);
      document.removeEventListener('keydown', release, true);
    };
  }, []);
  // Focus follows the step swap (#576 acceptance: keyboard order tracks the
  // visual order). Only on a change of step, so typing is never interrupted.
  useEffect(() => {
    if (step === 'review') reviewHeading.current?.focus({ preventScroll: true });
  }, [step]);

  /** Event switch (#576 decision 7): changing Event drops the picked
   *  incentives, with a warning first, and keeps the amount. */
  const chooseEvent = (e: PublicEvent) => {
    if (deadSlug) {
      // A dead pinned URL moves to the picked Event's pinned URL (#400).
      setDeadSlug(false);
      setLinkWarning(null);
      navigate(`/donate/${e.slug}`);
      return;
    }
    if (boundEvent && boundEvent.id !== e.id) {
      if (selections.length > 0) {
        setPendingEventSwitch(e);
        return;
      }
      // A refused switch (an operation in flight) keeps the old Event and never
      // navigates. An empty draft switches with no warning (#403).
      if (!flow.switchEvent(boundEvent.name)) return;
    }
    commitEventPick(e);
  };
  const commitEventPick = (e: PublicEvent) => {
    setChoosingEvent(false);
    // A pinned URL already names the re-picked Event (and maybe its Channel):
    // nothing changes (#504).
    if (eventSlug && boundEvent?.id === e.id) return;
    setPickedEventId(e.id);
    // A successful pick pins the URL to the picked Event (#399/#400), keeping
    // the query (tab/amount). The pinned flow binds the session on mount, so
    // the pick itself does not write EVENT_KEY.
    navigate(`/donate/${e.slug}${location.search}`, { replace: true });
  };
  const eventSwitchModal = pendingEventSwitch && (
    <Modal title="Switch event?" onClose={() => setPendingEventSwitch(null)}>
      <p className="font-body text-sm mb-4">
        Switching to {pendingEventSwitch.name} removes your picks from {boundEvent?.name}. Your
        donation amount stays.
      </p>
      <button
        className="btrl-button btrl-button-outline mr-3"
        onClick={() => setPendingEventSwitch(null)}
      >
        Cancel
      </button>
      <button
        className="btrl-button"
        onClick={() => {
          const e = pendingEventSwitch;
          setPendingEventSwitch(null);
          if (boundEvent && !flow.switchEvent(boundEvent.name)) return;
          commitEventPick(e);
        }}
      >
        Switch &amp; clear those picks
      </button>
    </Modal>
  );

  /** A payment that did not start says why above the review, which can be
   *  scrolled out of view under the fixed pay button. */
  const messages = useRef<HTMLDivElement | null>(null);
  const submitReview = async () => {
    await flow.checkout();
    setTimeout(() => {
      if (messages.current?.childElementCount)
        messages.current.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    }, 0);
  };
  const errors = (
    <div ref={messages}>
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
    </div>
  );
  // The payment redirect is in flight: a spinner until the browser is away for
  // the payment page. The read-only review shows only on the way back.
  if (flow.redirecting) return <LoadingSpinner />;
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
  // The link names an open Stream that the effect above is about to select: no
  // "Choose a stream" state in between.
  if (awaitingStream && linkedStreamId && !linkConsumed && !flow.pendingChannelId)
    return <LoadingSpinner />;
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
    // The closed page (#576 decision 15): the same on / and /donate.
    if (entryEvents.length === 0)
      return (
        <div className="max-w-3xl mx-auto p-8 text-center">
          {warning}
          <img
            src={emblemSrcFor(resolved, season)}
            alt="ESA emblem"
            className="w-full max-w-sm mb-6 rounded-sm mx-auto"
          />
          <p className="font-body mb-4">No event is open for donations right now.</p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link to="/wallet" className="btrl-button btrl-button-outline">
              My wallet
            </Link>
            <Link to="/help" className="btrl-button btrl-button-outline">
              Help
            </Link>
          </div>
        </div>
      );
    return (
      <div className="max-w-3xl mx-auto p-8">
        {warning}
        {eventSwitchModal}
        <h2 className="font-display text-2xl mb-4">Choose an event to donate to</h2>
        <div className="flex flex-col gap-4">
          {entryEvents.map((e) => (
            <button key={e.id} className="btrl-panel p-4 text-left" onClick={() => chooseEvent(e)}>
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

  /** The one Stream picker: in the header row, or in the middle of the page on
   *  desktop while the Event waits for the pick. */
  const centredPicker = choosingStream && desktop;
  const streamPicker = (
    <div
      ref={pickerRef}
      role="group"
      aria-label="Stream"
      className={
        centredPicker ? 'flex flex-wrap justify-center gap-4' : 'shrink-0 flex flex-wrap gap-2'
      }
    >
      {eventChannels.map((c, index) => {
        const selected = selectedChannelId === c.id;
        return (
          <button
            key={c.id}
            aria-pressed={selected}
            disabled={busy}
            onClick={() => {
              pickIntent.current = c.id;
              focusPicked.current = c.id;
              flow.selectChannel(c.id);
              pinPickedChannel();
            }}
            className={`font-data font-bold uppercase px-4 rounded-sm border-2 ${
              centredPicker ? 'min-w-[208px] min-h-[64px] text-[22px]' : 'text-sm py-2'
            }`}
            style={{
              // Until one is chosen the Streams are the one thing that stands
              // out (#576 decision 14).
              borderColor: awaitingStream ? 'var(--accent)' : 'transparent',
              background: selected ? 'var(--accent)' : 'var(--border)',
              // The CTA ink on the accent fill, not literal black: black is only
              // 3.6:1 on the winter light accent (#529, #574).
              color: selected ? 'var(--cta-text)' : undefined,
            }}
          >
            {/* CONTEXT.md: the Channels of a live Event display as Stream 1, Stream 2, … */}
            {`Stream ${index + 1}`}
          </button>
        );
      })}
    </div>
  );

  /** The one pay button of the review, in the payment card on desktop and in
   *  the fixed bottom bar below 1024px (#576 decisions 8–9). Over budget it
   *  becomes the one-click raise (#576 decision 11). */
  const paySlot = over ? (
    <button
      type="button"
      className="btrl-button w-full min-h-[52px]"
      disabled={busy}
      onClick={() => raise('review')}
    >
      Raise my donation to {fmt(raiseCents)}
    </button>
  ) : (
    <button
      type="submit"
      form="donate-review"
      className="btrl-button w-full min-h-[52px]"
      disabled={busy || !flow.reviewReady || !plan || flow.corrected || awaitingStream}
    >
      {busy
        ? 'Checking review...'
        : `Confirm & donate ${fmt(plan?.new_money_cents ?? 0)}${plan?.requires_shipping ? ' + shipping' : ''}`}
    </button>
  );

  /** Beside every pay button it unlocks: in the payment card and, below 1024px,
   *  in the fixed bottom bar. */
  const confirmCorrected = flow.corrected && (
    <button
      type="button"
      className="btrl-button w-full mb-3"
      disabled={busy}
      onClick={flow.confirmCorrected}
    >
      Confirm corrected review
    </button>
  );

  /** The review's rows (#576 decision 8). Nothing to show — no picks and no
   *  automatic rows — leaves no review column: the checkout card stands alone. */
  const reviewRows =
    plan && draft
      ? reviewBlocks(plan, {
          selections: draft.selections,
          totals: false,
          commentPresent: !!draft.comment.trim(),
          defaultTarget: flow.defaultTarget,
          defaultTargetChain: flow.defaultTargetChain,
          targetRemaining,
          previewError: flow.previewError,
          onAutoOptOutChange: flow.setAutoOptOut,
          flags,
        })
      : [];
  const reviewing = reviewRows.length > 0;

  return (
    <>
      <div className="max-w-[1304px] mx-auto px-4 lg:px-8 pb-10">
        {/* One slim header row (#576 decision 2): Event, Stream picker (hidden
            for a single Stream) and the amounts. The charity name waits for
            #589; the total raised lives in the navbar and is never repeated
            here (#581 decision 7). The review has no such row: an amount picked
            there would not change what is charged. */}
        {step === 'donate' && (
          <header
            className={`grid grid-cols-[1fr_auto] lg:flex lg:items-center gap-x-4 lg:gap-x-8 gap-y-3 py-3 lg:py-4 items-center ${
              // On desktop a line and some space set the incentives apart.
              awaitingStream ? '' : 'lg:pb-6 lg:mb-3 lg:border-b border-[var(--border-strong)]'
            }`}
          >
            <div className="min-w-0 lg:mr-auto flex flex-wrap items-baseline gap-3">
              <h1 className="font-display text-2xl lg:text-4xl leading-none">{boundEvent!.name}</h1>
              {(entryEvents?.length ?? 0) > 1 && (
                <button
                  className="font-data text-sm text-d-yellow"
                  disabled={busy}
                  onClick={() => setChoosingEvent(true)}
                >
                  Change event
                </button>
              )}
            </div>
            {eventChannels.length === 0 ? (
              <p className="font-body text-sm">No streams are open right now.</p>
            ) : (
              (eventChannels.length > 1 || awaitingStream) && !centredPicker && streamPicker
            )}
            {/* The amount waits for the Stream: dimmed and inactive, with the
                saved amount still marked. */}
            <div
              role="group"
              aria-label="Donation amount"
              aria-describedby={choosingStream ? 'choose-stream' : undefined}
              className="col-span-2 lg:w-[460px]"
            >
              <div className="grid grid-cols-5 gap-1.5 lg:gap-2">
                {[5, 10, 25, 50].map((value) => {
                  const selected = validAmount && cents === value * 100;
                  return (
                    <button
                      key={value}
                      aria-pressed={selected}
                      disabled={choosingStream}
                      className={`btrl-button px-0 ${selected ? 'btrl-button-purple' : 'btrl-button-outline'}`}
                      onClick={() => setAmountInput(String(value))}
                    >
                      ${value}
                    </button>
                  );
                })}
                <input
                  aria-label="Other amount ($)"
                  type="number"
                  min="1"
                  step="0.01"
                  placeholder="Other"
                  className="min-w-0 px-3 py-2 font-data text-sm tabular-nums disabled:opacity-50"
                  disabled={choosingStream}
                  value={amount}
                  onChange={(e) => setAmountInput(sanitizeMoneyInput(e.target.value))}
                />
              </div>
              {!validAmount && (
                <p className="font-data text-sm mt-2" role="alert">
                  Minimum donation amount is $1.00.
                </p>
              )}
            </div>
          </header>
        )}
        {step === 'donate' && confirmation && confirmation === success?.receipt && (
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
        {eventSwitchModal}
        {flow.pendingChannelId && (
          <Modal title="Switch stream?" onClose={flow.cancelChannelSwitch}>
            <p className="font-body text-sm mb-4">
              Switching removes your current stream&apos;s selections. Shared selections and your
              donation amount stay.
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
        {step === 'donate' ? (
          <>
            {choosingStream && (
              <div className="py-12 lg:py-32 text-center">
                <h2 className="font-display text-4xl lg:text-5xl leading-none mb-4">
                  Choose a stream
                </h2>
                <p id="choose-stream" className="font-body">
                  {centredPicker
                    ? 'Pick a stream to see its polls, targets and rewards.'
                    : 'Pick a stream above to see its polls, targets and rewards.'}
                </p>
                {centredPicker && <div className="mt-8">{streamPicker}</div>}
              </div>
            )}
            {/* Several Streams and none chosen: the incentives wait for the
                Stream pick (#576 decision 14). Below 1024px the three columns
                become tabs that stay in reach (#576 decision 4); the one
                switcher, with one category mapping (#576 e). */}
            {!awaitingStream && (
              // A draft that expired or was deleted while the page stayed open
              // comes back, at the amount on screen, with the donor's next
              // action here: without one every Add would do nothing.
              <div
                onClickCapture={() => {
                  if (!draft && validAmount) flow.confirmAmount(cents, 'donate');
                }}
              >
                <CategorySwitcher />
                <div className="grid lg:grid-cols-3 gap-5">
                  {CATEGORY_TABS.map(({ category, tab: tabKey }) => (
                    <section
                      key={category}
                      aria-label={CATEGORY_DISPLAY[category]}
                      className={`min-w-0 ${tab === tabKey ? 'block' : 'hidden lg:block'}`}
                    >
                      {category === 'poll' ? (
                        <PollList onOpen={(id) => openIncentive({ category, id })} />
                      ) : category === 'target' ? (
                        <TargetList onOpen={(id) => openIncentive({ category, id })} />
                      ) : (
                        <RewardList onOpen={(id) => openIncentive({ category, id })} />
                      )}
                    </section>
                  ))}
                </div>
                {incentive && (
                  <OpenIncentiveDialog
                    key={`${incentive.category}:${incentive.id}`}
                    incentive={incentive}
                    eventSlug={boundEvent?.slug ?? ''}
                    onClose={closeIncentive}
                  />
                )}
              </div>
            )}
          </>
        ) : (
          <>
            <button
              type="button"
              className="font-data font-bold text-sm min-h-[44px]"
              style={{ color: 'var(--link)' }}
              onClick={() => flow.setStep('donate')}
            >
              ← Edit amount or incentives
            </button>
            {/* The page heading of this step: the Event's header row is not on it.
                tabIndex -1 lets the step swap move focus here (#576). */}
            <h1
              ref={reviewHeading}
              tabIndex={-1}
              className="font-display text-3xl leading-none mb-3 outline-none"
            >
              Review
            </h1>
            {/* Two columns on desktop: incentives left, amount, donor fields and
                the pay button right (#576 decision 8); below 1024px one column
                with payment first (#576 decision 9). With nothing to review the
                checkout card stands alone, centred, with no empty left column. */}
            <div
              className={
                reviewing
                  ? 'grid lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)] gap-5 lg:gap-6 items-start'
                  : 'max-w-[420px] mx-auto w-full'
              }
            >
              <form
                id="donate-review"
                aria-label="Your donation"
                className={`btrl-panel p-4 lg:p-6${
                  reviewing ? ' lg:order-2 lg:sticky lg:top-[calc(var(--nav-bottom)+16px)]' : ''
                }`}
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitReview();
                }}
              >
                {plan && <PledgeTotals plan={plan} />}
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
                {/* Name the Event where the money is committed; the button stays amount-only (#401). */}
                {boundEvent && (
                  <p className="font-data text-sm mb-3">
                    You are donating to <strong>{boundEvent.name}</strong>
                    {eventChannels.map((c, index) =>
                      c.id === selectedChannelId ? ` — Stream ${index + 1}` : null,
                    )}
                  </p>
                )}
                {!plan || over ? (
                  <p role="alert">
                    Selections exceed the donation amount or are invalid. Edit selections or raise
                    the amount before paying.
                  </p>
                ) : null}
                {/* The pay button sticks inside the card at desktop (#576
                    decision 12): always fully visible, above the floating
                    Feedback button's lane at the window's bottom right. */}
                <div
                  className="max-lg:hidden sticky bottom-14 -mx-6 -mb-4 px-6 pt-3 pb-4 mt-2 rounded-b-sm"
                  style={{ background: 'var(--surface-raised)' }}
                >
                  {confirmCorrected}
                  {paySlot}
                </div>
              </form>
              {reviewing && (
                <section aria-label="Your incentives" className="min-w-0">
                  {reviewRows}
                </section>
              )}
            </div>
          </>
        )}
      </div>
      {/* The bottom bar is always visible, with the totals, the picks and the
          one main button (#576 decision 6). Fixed, with one height for every
          state: neither the bar nor the amount in it moves as picks come and
          go. The spacer keeps the end of the page clear of the bar and of the
          Feedback button, which floats above it (#576 decision 12) (#578). */}
      {step === 'donate' && (
        <div aria-hidden="true" style={{ height: 'calc(var(--bottom-bar, 72px) + 24px)' }} />
      )}
      {step === 'donate' && (
        <div
          data-testid="donate-bottom-bar"
          className="donate-bottom-bar fixed inset-x-0 bottom-0 z-30 border-t"
          style={{
            height: 'var(--bottom-bar, 72px)',
            background: 'var(--surface-raised)',
            borderColor: 'var(--border-strong)',
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          }}
        >
          <div className="h-full max-w-[1304px] mx-auto px-4 lg:px-8 flex items-center gap-x-4 lg:gap-x-8">
            <div className="font-data text-sm shrink-0 min-w-[75px]">
              {overText ? (
                <InfoTip text={overText}>
                  <span className="flex items-center gap-1 leading-tight">
                    Donation
                    <AlertIcon
                      strokeWidth={2}
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: 'var(--danger-text)' }}
                    />
                  </span>
                  <span
                    className="block font-display text-2xl leading-none"
                    style={{ color: 'var(--danger-text)' }}
                  >
                    {fmt(draft?.amountCents ?? cents)}
                  </span>
                </InfoTip>
              ) : (
                <>
                  <span className="block leading-tight">Donation</span>
                  <span
                    className={`block font-display text-2xl leading-none text-d-yellow ${choosingStream ? 'opacity-50' : ''}`}
                  >
                    {fmt(draft?.amountCents ?? cents)}
                  </span>
                </>
              )}
            </div>
            {!awaitingStream &&
              CATEGORY_TABS.map(({ category }) => (
                <BottomSummary
                  key={category}
                  category={category}
                  pickedText={pickedText(category)}
                />
              ))}
            <div className="ml-auto min-w-0 lg:shrink-0 flex">
              {awaitingStream ? (
                // Dimmed like the amounts: it leads to the picker, never onward.
                <button
                  type="button"
                  className="btrl-button h-12 px-2 lg:px-5 opacity-50"
                  onClick={() => {
                    pickerRef.current?.querySelector('button')?.focus({ preventScroll: true });
                    pickerRef.current?.scrollIntoView?.({ block: 'center' });
                  }}
                >
                  Choose a stream
                </button>
              ) : over ? (
                <button
                  type="button"
                  // Two lines on phones, inside the one button height.
                  className="btrl-button h-12 max-lg:w-[140px] py-0 px-1 lg:px-3 max-lg:text-[16px] max-lg:leading-tight"
                  disabled={busy}
                  onClick={() => raise('donate')}
                >
                  Raise my donation to {fmt(raiseCents)}
                </button>
              ) : (
                <button
                  type="button"
                  className="btrl-button h-12 min-w-[140px] whitespace-nowrap max-lg:px-3"
                  disabled={!validAmount || busy}
                  onClick={reviewFromDonate}
                >
                  {/* Until something is picked the button reads "Skip incentives"
                      (#576 decision 6); both buttons lead to the review. */}
                  {selections.length === 0 ? 'Skip incentives' : 'Review'} →
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {/* Below 1024px the review's pay button is fixed at the bottom (#576
          decision 9), with the same Feedback lane as the bottom bar. */}
      {step === 'review' && (
        <div
          className="lg:hidden sticky bottom-0 z-30 border-t"
          style={{
            background: 'var(--surface-raised)',
            borderColor: 'var(--border-strong)',
            paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
          }}
        >
          <div className="pl-4 pr-[112px] py-3">
            {confirmCorrected}
            {paySlot}
          </div>
        </div>
      )}
    </>
  );
}

/** The dialog of the open incentive; none when the catalog no longer has it. */
function OpenIncentiveDialog({
  incentive: { category, id },
  ...rest
}: {
  incentive: OpenIncentive;
  eventSlug: string;
  onClose: () => void;
}) {
  const { rewards, polls, targets } = useDraftPledge();
  const reward = category === 'reward' && rewards.find((r) => r.id === id);
  if (reward) return <RewardDialog reward={reward} {...rest} />;
  const poll = category === 'poll' && polls.find((p) => p.id === id);
  if (poll) return <PollDialog poll={poll} {...rest} />;
  const target = category === 'target' && targets.find((g) => g.id === id);
  if (target) return <TargetDialog target={target} {...rest} />;
  return null;
}

function useDesktop() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia?.(DESKTOP);
      query?.addEventListener('change', onChange);
      return () => query?.removeEventListener('change', onChange);
    },
    () => window.matchMedia?.(DESKTOP).matches ?? false,
  );
}

/** One bottom-bar category summary: the picks and the Pool total (#576 decision 6). */
function BottomSummary({ category, pickedText }: { category: PoolCategory; pickedText: string }) {
  const { used, amount, over } = useCategoryUsage(category);
  return (
    <div className="hidden lg:block flex-1 min-w-0 font-data text-sm leading-tight">
      <span className="block truncate">
        <strong>{CATEGORY_DISPLAY[category]}:</strong> {pickedText}
      </span>
      <span
        className="block tabular-nums"
        style={{ color: over ? 'var(--danger-text)' : undefined }}
      >
        {fmt(used)} of {fmt(amount)}
        {over && (
          <>
            {' '}
            <span aria-hidden="true">!</span>
            <span className="sr-only">, over budget</span>
          </>
        )}
      </span>
    </div>
  );
}
