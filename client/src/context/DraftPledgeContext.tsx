import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import {
  effectiveStock,
  targetEligibility,
  isAvailableOn,
  planAutoPollPick,
  planPledge,
  pollEligibility,
  pollOptionEligibility,
  rewardEligibility,
  sameVariant,
  sellableUnits,
  unitKey,
  type AutoOptOut,
  type AutoOptOutCategory,
  type AutoPickPoll,
  type PledgePlan,
  type PledgeSelection,
  type PoolCategory,
} from '@dono/shared';
import { getRewards } from '../api/rewards';
import { CATEGORY_TABS } from '../lib/categoryWords';
import { rewardLineLabel, siblingQuantity, stepperMax } from '../lib/rewardVariants';
import { getPolls } from '../api/polls';
import { getTargets } from '../api/targets';
import { getChannels } from '../api/channels';
import { getDonor } from '../api/donor';
import {
  createPledge,
  reconcilePledge,
  cancelPledge,
  continuePledge,
  getDefaultTargetPreview,
  type DefaultTargetPreview,
} from '../api/pledge';
import { isSessionActive } from '../utils/authToken';
import { useFeatureFlags } from './FeatureFlagsContext';
import { INCENTIVES_POLL_MS, DEFAULT_VOTE_AMOUNT, DEFAULT_TARGET_AMOUNT } from '../config';
import {
  apiErrorMessage,
  type DraftSelection,
  type Reward,
  type Poll,
  type Target,
  type Channel,
  type Pledge,
} from '../types';

// API rows omit unset flags; the shared eligibility rule wants them explicit.
const asReward = (r: Reward) => ({
  ...r,
  channel_id: r.channel_id ?? null,
  is_active: r.is_active !== false,
});
const asTarget = (g: Target) => ({
  ...g,
  channel_id: g.channel_id ?? null,
  is_active: g.is_active !== false,
  is_complete: !!g.is_complete,
});
const asPoll = (p: Poll) => ({
  ...p,
  channel_id: p.channel_id ?? null,
  is_active: p.is_active !== false,
  ends_at: p.ends_at ?? null,
  allow_custom_entries: !!p.allow_custom_entries,
});

/** The donate flow has two steps: donate and review (#576 decision 11). Drafts
 *  saved before the D2 page carry `amount` or `browse`; parseDraft reads both as
 *  `donate`. */
export type DraftStep = 'donate' | 'review';
export type IncentiveCategory = 'rewards' | 'polls' | 'targets';

/** One poll's staged (uncommitted) edits (#76). Staged amounts never enter the
 *  resumable browser draft; they live on the provider so back and forward
 *  between the donate and review steps keeps them (#576 decision 11). */
export interface PollStaging {
  /** Typed money strings per option id; '' stages a removal of a committed option. */
  amounts: Record<string, string>;
  /** A staged write-in (validated when staged in the modal). */
  writeIn?: { label: string; amount: string };
  /** A staged removal of the committed write-in. */
  writeInRemoval?: boolean;
}
export type OpenCards = Partial<Record<PoolCategory, string[]>>;
export interface DraftPledge {
  id: string;
  updatedAt: number;
  amountCents: number;
  selections: DraftSelection[];
  channelId: string | null;
  eventSlug: string | null;
  path: string;
  comment: string;
  displayName: string;
  lastStep: DraftStep;
  tab: IncentiveCategory;
  pendingToken: string | null;
  /**
   * Categories whose automatic money the donor removed at review (#516). It
   * lasts until the donor undoes it — also across amount and pick changes and
   * back-navigation, because it lives in the draft, not in the review render.
   */
  autoOptOut: AutoOptOut;
}
const STORAGE_KEY = 'donation_draft_v1';
const TTL = 24 * 60 * 60 * 1000;
const EMAIL_KEY = 'last_donor_email';
const NAME_KEY = 'last_donor_display_name';

function parseDraft(raw: string | null): DraftPledge | null {
  try {
    if (!raw) return null;
    const d: DraftPledge = JSON.parse(raw);
    // A draft saved before the goal -> target rename (#510) keeps its old
    // names; read them as the new ones instead of dropping the cart.
    if (d && (d.tab as string) === 'goals') d.tab = 'targets';
    // A draft saved before the two-step D2 page (#576) opened at `amount` or
    // `browse`; both open at the donate step now. Read raw JSON, not the type:
    // the old values are exactly what this maps.
    if (d && ((d.lastStep as string) === 'amount' || (d.lastStep as string) === 'browse'))
      d.lastStep = 'donate';
    if (d && Array.isArray(d.selections))
      for (const i of d.selections) if (i && (i.kind as string) === 'GOAL') i.kind = 'TARGET';
    if (
      !d ||
      typeof d.id !== 'string' ||
      !d.id ||
      !Number.isSafeInteger(d.updatedAt) ||
      !Number.isSafeInteger(d.amountCents) ||
      d.amountCents < 100 ||
      d.amountCents > 2147483647 ||
      !Array.isArray(d.selections) ||
      !['donate', 'review'].includes(d.lastStep) ||
      !['rewards', 'polls', 'targets'].includes(d.tab) ||
      typeof d.path !== 'string' ||
      !/^\/donate(?:\/[a-z0-9-]+){0,2}$/.test(d.path) ||
      typeof d.comment !== 'string' ||
      typeof d.displayName !== 'string' ||
      (d.channelId !== null && typeof d.channelId !== 'string') ||
      (d.eventSlug !== null && typeof d.eventSlug !== 'string') ||
      (d.pendingToken !== null && typeof d.pendingToken !== 'string')
    )
      return null;
    // Drafts saved before #516 have no opt-out; anything malformed reads as
    // today's behaviour (both false), never as a dropped cart.
    const opt = d.autoOptOut as Partial<AutoOptOut> | undefined;
    d.autoOptOut = {
      poll: opt?.poll === true,
      target: opt?.target === true,
    };
    if (
      d.selections.some(
        (i) =>
          !i ||
          !['REWARD', 'TARGET', 'POLL_VOTE', 'POLL_CUSTOM'].includes(i.kind) ||
          typeof i.target_id !== 'string' ||
          !Number.isSafeInteger(i.amount_cents) ||
          i.amount_cents < 100 ||
          !Number.isSafeInteger(i.insertion_order) ||
          i.insertion_order! < 0 ||
          (i.quantity !== undefined && (!Number.isSafeInteger(i.quantity) || i.quantity < 1)) ||
          // Old drafts predate variant_id; absent and null are the base unit.
          (i.variant_id !== undefined && i.variant_id !== null && typeof i.variant_id !== 'string'),
      )
    )
      return null;
    // A pending payment MUST be reconciled even after the local draft's TTL.
    if (!d.pendingToken && Date.now() - d.updatedAt >= TTL) return null;
    return d;
  } catch {
    return null;
  }
}
function loadDraft() {
  try {
    sessionStorage.removeItem('donation_cart_v1');
  } catch {
    // Blocked session storage holds no obsolete cart to drop.
  }
  const draft = parseDraft(localStorage.getItem(STORAGE_KEY));
  if (!draft) localStorage.removeItem(STORAGE_KEY);
  return draft;
}

/** Keep stable catalog/option order while replacing live records. */
function mergeById<T extends { id: string }>(old: T[], fresh: T[]): T[] {
  const byId = new Map(fresh.map((i) => [i.id, i]));
  return [
    ...old.filter((i) => byId.has(i.id)).map((i) => byId.get(i.id)!),
    ...fresh.filter((i) => !old.some((o) => o.id === i.id)),
  ];
}

interface SuccessReceipt {
  amountCents: number;
  sessionEpoch: number;
}
interface PaymentSuccess {
  receipt: SuccessReceipt;
  acknowledged: boolean;
}

interface DraftContextValue {
  draft: DraftPledge | null;
  selections: DraftSelection[];
  rewards: Reward[];
  polls: Poll[];
  targets: Target[];
  channels: Channel[];
  loading: boolean;
  selectedChannelId: string | null;
  pendingChannelId: string | null;
  selectChannel: (id: string, path?: string, eventSlug?: string | null) => void;
  confirmChannelSwitch: () => void;
  cancelChannelSwitch: () => void;
  /** False when the switch was refused (pending pledge or an operation in flight). */
  switchEvent: (fromEventName: string) => boolean;
  confirmAmount: (amount: number, step: DraftStep) => void;
  setStep: (step: DraftStep) => void;
  setTab: (tab: IncentiveCategory) => void;
  addSelection: (item: DraftSelection) => void;
  removeSelection: (kind: DraftSelection['kind'], id: string, variantId?: string | null) => boolean;
  incrementRewardQuantity: (id: string, variantId?: string | null) => void;
  decrementRewardQuantity: (id: string, variantId?: string | null) => void;
  email: string;
  setEmail: (email: string) => void;
  setComment: (comment: string) => void;
  setDisplayName: (name: string) => void;
  /** Remove or restore one category's automatic money at review (#516). */
  setAutoOptOut: (category: AutoOptOutCategory, optedOut: boolean) => void;
  /** Typed but unconfirmed poll amounts, kept across step history (#576 decision 11). */
  pollStaging: Record<string, PollStaging>;
  setPollStaging: Dispatch<SetStateAction<Record<string, PollStaging>>>;
  /** Typed target amounts per target id, kept across step history like pollStaging. */
  targetAmounts: Record<string, string>;
  setTargetAmounts: Dispatch<SetStateAction<Record<string, string>>>;
  /** The unfolded cards of a long category; unset until the donor touches one. */
  openCards: OpenCards;
  setOpenCards: Dispatch<SetStateAction<OpenCards>>;
  plan: PledgePlan | null;
  notices: string[];
  error: string;
  busy: boolean;
  reviewReady: boolean;
  pending: Pledge | null;
  paymentChecking: boolean;
  success: PaymentSuccess | null;
  acknowledgeSuccess: (receipt: SuccessReceipt) => void;
  defaultTarget: { id: string; title: string } | null;
  defaultTargetChain: DefaultTargetPreview['chain'];
  previewError: boolean;
  corrected: boolean;
  confirmCorrected: () => void;
  review: () => Promise<void>;
  refreshEditable: () => Promise<void>;
  checkout: () => Promise<void>;
  checkPayment: () => Promise<void>;
  editPending: () => Promise<void>;
  continuePayment: () => Promise<void>;
  prefillFromLink: (params: URLSearchParams) => string | null;
  /** The Channel of the incentive a link names; null for a shared or unknown one. */
  linkedChannelId: (params: URLSearchParams) => string | null;
  paymentObserver: (token: string) => (pledge: Pledge) => void;
}
const DraftContext = createContext<DraftContextValue | null>(null);
// Context hooks share the provider module; they do not define render components.
// eslint-disable-next-line react-refresh/only-export-components
export function useOptionalDraftPledge() {
  return useContext(DraftContext);
}
// eslint-disable-next-line react-refresh/only-export-components
export function useDraftPledge() {
  const ctx = useOptionalDraftPledge();
  if (!ctx) throw new Error('useDraftPledge must be used within DraftPledgeProvider');
  return ctx;
}

export function DraftPledgeProvider({ children }: { children: ReactNode }) {
  const [draft, setDraft] = useState(loadDraft);
  const current = useRef(draft);
  const epoch = useRef(0);
  const paymentRequest = useRef(0);
  const mounted = useRef(true);
  /** A user-visible operation (checkout, payment) that must block local edits. */
  const flight = useRef(false);
  /** A catalog refresh is in flight (the timer's silent one counts). */
  const catalogFlight = useRef(false);
  /**
   * A foreground refresh is in flight, so structural edits wait (#403). The
   * timer's silent refresh holds no lock: a tick must never block a button,
   * and a concurrent edit only drops that refresh's own result (guard below).
   */
  const catalogLock = useRef(false);
  /** The newest catalog refresh, so a superseded one never applies or releases its UI. */
  const catalogRequest = useRef(0);
  const [busy, setBusy] = useState(false);
  const [reviewReady, setReviewReady] = useState(false);
  const [externalRevision, setExternalRevision] = useState(0);
  const [pending, setPending] = useState<Pledge | null>(null);
  const [paymentChecking, setPaymentChecking] = useState(!!draft?.pendingToken);
  const [success, setSuccess] = useState<PaymentSuccess | null>(null);
  const [pollStaging, setPollStaging] = useState<Record<string, PollStaging>>({});
  const [targetAmounts, setTargetAmounts] = useState<Record<string, string>>({});
  const [openCards, setOpenCards] = useState<OpenCards>({});
  const acknowledgeSuccess = useCallback((receipt: SuccessReceipt) => {
    // Receipt identity binds acknowledgement to the matched draft/token outcome.
    setSuccess((latest) =>
      latest?.receipt === receipt && receipt.sessionEpoch === epoch.current
        ? { ...latest, acknowledged: true }
        : latest,
    );
  }, []);
  const [error, setError] = useState('');
  const [notices, setNotices] = useState<string[]>([]);
  const [allRewards, setRewards] = useState<Reward[]>([]);
  const [allPolls, setPolls] = useState<Poll[]>([]);
  const [allTargets, setTargets] = useState<Target[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(true);
  const [channelId, setChannelId] = useState<string | null>(draft?.channelId ?? null);
  const channelRef = useRef(channelId);
  const routeRef = useRef({ path: draft?.path ?? '/donate', eventSlug: draft?.eventSlug ?? null });
  const [pendingChannel, setPendingChannel] = useState<{
    id: string;
    path: string;
    eventSlug: string | null;
  } | null>(null);
  const [email, setEmail] = useState(() => localStorage.getItem(EMAIL_KEY) ?? '');
  const [wallet, setWallet] = useState<number | null>(null);
  const [defaultTarget, setDefaultTarget] = useState<{ id: string; title: string } | null>(null);
  const [defaultTargetChain, setDefaultTargetChain] = useState<DefaultTargetPreview['chain']>([]);
  const [previewError, setPreviewError] = useState(false);
  const [correctedPlan, setCorrectedPlan] = useState<PledgePlan | null>(null);
  const [corrected, setCorrected] = useState(false);
  const consumedLinks = useRef(new Set<string>());

  const store = useCallback((next: DraftPledge | null) => {
    current.current = next;
    setDraft(next);
    channelRef.current = next?.channelId ?? null;
    setChannelId(channelRef.current);
    if (next) {
      routeRef.current = { path: next.path, eventSlug: next.eventSlug };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } else localStorage.removeItem(STORAGE_KEY);
  }, []);
  // Every async operation captures all four guards, not just a token or id.
  const guard = useCallback(() => {
    const before = current.current;
    const sessionEpoch = epoch.current;
    return () =>
      mounted.current &&
      sessionEpoch === epoch.current &&
      before?.id === current.current?.id &&
      before?.updatedAt === current.current?.updatedAt &&
      before?.pendingToken === current.current?.pendingToken;
  }, []);
  /**
   * Apply a structural patch to the draft. Returns false when the edit is
   * refused (pending pledge, a request in flight, or a foreground catalog
   * refresh), so callers that pair a cart edit with local state can keep the
   * two in step (#529).
   */
  const edit = useCallback(
    (patch: Partial<DraftPledge>): boolean => {
      const d = current.current;
      if (!d || d.pendingToken || flight.current) return false;
      // Structural edits wait for a foreground catalog refresh (#403), never for
      // the timer's silent one: it must not drop a keystroke, disable an input
      // (which also blurs it) or eat a button click.
      const structural = 'selections' in patch || 'amountCents' in patch || 'channelId' in patch;
      if (structural && catalogLock.current) return false;
      setError('');
      // Removing/restoring automatic money (#516) changes the plan like a
      // structural edit, but it never needs a catalog refresh, so the review
      // stays ready and only an outstanding server correction is dropped.
      if (structural || 'autoOptOut' in patch) {
        setCorrectedPlan(null);
        setCorrected(false);
      }
      if (structural) {
        setReviewReady(false);
      }
      store({ ...d, ...patch, updatedAt: Math.max(Date.now(), d.updatedAt + 1) });
      return true;
    },
    [store],
  );
  const clearLocal = useCallback(() => {
    epoch.current += 1;
    flight.current = false;
    catalogFlight.current = false;
    catalogLock.current = false;
    setBusy(false);
    setPending(null);
    setPaymentChecking(false);
    setWallet(null);
    setReviewReady(false);
    setCorrectedPlan(null);
    setCorrected(false);
    setPendingChannel(null);
    setSuccess(null);
    setError('');
    setNotices([]);
    setPollStaging({});
    setTargetAmounts({});
    setOpenCards({});
    consumedLinks.current.clear();
    store(null);
  }, [store]);

  useEffect(() => {
    mounted.current = true;
    const storage = (event: StorageEvent) => {
      if (event.storageArea && event.storageArea !== localStorage) return;
      if (event.key === 'donor_session_active') {
        session();
        return;
      }
      if (event.key !== STORAGE_KEY && event.key !== null) return;
      // Queued events can describe an earlier write or removal. Read the actual
      // durable value before deciding which revision wins, including deletion.
      const raw = localStorage.getItem(STORAGE_KEY);
      const next = parseDraft(raw);
      if (raw !== null && !next) return;
      if (next && current.current && JSON.stringify(next) === JSON.stringify(current.current))
        return;
      if (next && current.current && next.updatedAt < current.current.updatedAt) {
        // A delayed write can already have replaced storage. Restore the winner.
        localStorage.setItem(STORAGE_KEY, JSON.stringify(current.current));
        return;
      }
      epoch.current += 1;
      flight.current = false;
      catalogFlight.current = false;
      catalogLock.current = false;
      setBusy(false);
      setReviewReady(false);
      setExternalRevision((v) => v + 1);
      setPending(null);
      setPaymentChecking(!!next?.pendingToken);
      setCorrectedPlan(null);
      setCorrected(false);
      setNotices([]);
      setError('');
      setSuccess(null);
      setPendingChannel(null);
      // A storage event already wrote storage. Never echo it into another tab.
      current.current = next;
      setDraft(next);
      channelRef.current = next?.channelId ?? null;
      setChannelId(channelRef.current);
      if (next) routeRef.current = { path: next.path, eventSlug: next.eventSlug };
    };
    const session = () => {
      epoch.current += 1;
      if (!isSessionActive()) clearLocal();
      else {
        setWallet(null);
        setReviewReady(false);
        flight.current = false;
        catalogFlight.current = false;
        catalogLock.current = false;
        setBusy(false);
        setExternalRevision((v) => v + 1);
      }
    };
    window.addEventListener('storage', storage);
    window.addEventListener('donor-token-changed', session);
    const timer = setInterval(() => {
      const d = current.current;
      if (d && !d.pendingToken && !flight.current && Date.now() - d.updatedAt >= TTL) clearLocal();
    }, 60000);
    return () => {
      mounted.current = false;
      clearInterval(timer);
      window.removeEventListener('storage', storage);
      window.removeEventListener('donor-token-changed', session);
    };
  }, [clearLocal]);

  useEffect(() => {
    if (!draft || draft.pendingToken) return;
    const valid = guard();
    const timer = setTimeout(
      () => {
        if (valid() && !flight.current) clearLocal();
      },
      Math.max(0, TTL - (Date.now() - draft.updatedAt)),
    );
    return () => clearTimeout(timer);
  }, [draft, guard, clearLocal]);

  const applyPayment = useCallback(
    (pledge: Pledge) => {
      const d = current.current;
      if (
        !d ||
        pledge.pledge_token !== d.pendingToken ||
        (pledge.format === 'POOLED' && pledge.draft_id !== d.id)
      )
        return;
      setPending(pledge);
      setPaymentChecking(false);
      if (pledge.payment_state === 'FULFILLED') {
        setSuccess({
          receipt: {
            amountCents: pledge.format === 'POOLED' ? pledge.pledge_amount_cents : d.amountCents,
            sessionEpoch: epoch.current,
          },
          acknowledged: false,
        });
        store(null);
        // They belong to the donation that just went through.
        setTargetAmounts({});
        setPending(null);
      } else if (
        pledge.payment_state === 'NON_PAYMENT' &&
        pledge.can_edit &&
        pledge.format === 'POOLED'
      ) {
        setPending(null);
        store({
          ...d,
          pendingToken: null,
          lastStep: 'review',
          updatedAt: Math.max(Date.now(), d.updatedAt + 1),
        });
        setNotices(['No payment was taken. Non-payment confirmed; your draft is editable.']);
      }
    },
    [store],
  );
  const paymentObserver = useCallback(
    (token: string) => {
      const valid = guard();
      return (pledge: Pledge) => {
        if (valid() && current.current?.pendingToken === token) {
          paymentRequest.current += 1;
          applyPayment(pledge);
        }
      };
    },
    [guard, applyPayment],
  );
  const paymentAction = useCallback(
    async (action: typeof reconcilePledge, redirect = false) => {
      const token = current.current?.pendingToken;
      if (!token || flight.current) return;
      const unchanged = guard();
      const request = ++paymentRequest.current;
      const valid = () => unchanged() && request === paymentRequest.current;
      const operationEpoch = epoch.current;
      flight.current = true;
      setBusy(true);
      setError('');
      try {
        const result = await action(token);
        if (!valid()) return;
        applyPayment(result);
        if (redirect && result.can_continue && result.donate_url)
          window.location.assign(result.donate_url);
      } catch (e) {
        if (!valid()) return;
        const response = (e as { response?: { data?: { pledge?: Pledge } } }).response?.data
          ?.pledge;
        if (response) applyPayment(response);
        setError(
          apiErrorMessage(
            e,
            'Payment status is not confirmed. Editing and new checkout are blocked.',
          ),
        );
      } finally {
        if (mounted.current && epoch.current === operationEpoch) {
          flight.current = false;
          setBusy(false);
          setPaymentChecking(false);
        }
      }
    },
    [guard, applyPayment],
  );
  const checkPayment = useCallback(() => paymentAction(reconcilePledge), [paymentAction]);
  const editPending = useCallback(() => paymentAction(cancelPledge), [paymentAction]);
  const continuePayment = useCallback(() => paymentAction(continuePledge, true), [paymentAction]);

  useEffect(() => {
    if (!draft?.pendingToken) return;
    const unchanged = guard();
    const request = ++paymentRequest.current;
    const valid = () => unchanged() && request === paymentRequest.current;
    setPaymentChecking(true);
    reconcilePledge(draft.pendingToken)
      .then((result) => {
        if (valid()) applyPayment(result);
      })
      .catch((e) => {
        if (valid())
          setError(
            apiErrorMessage(
              e,
              'Payment status is not confirmed. Editing and new checkout are blocked.',
            ),
          );
      })
      .finally(() => {
        if (valid()) setPaymentChecking(false);
      });
  }, [draft?.id, draft?.updatedAt, draft?.pendingToken, externalRevision, guard, applyPayment]);

  useEffect(() => {
    if (
      pending?.format !== 'POOLED' ||
      !pending.channel_id ||
      pending.plan.usage_cents.target !== 0
    )
      return;
    const valid = guard();
    let active = true;
    setDefaultTarget(null);
    setDefaultTargetChain([]);
    setPreviewError(true);
    getDefaultTargetPreview(pending.channel_id)
      .then((preview) => {
        if (active && valid()) {
          setDefaultTarget(preview.target);
          setDefaultTargetChain(preview.chain);
          setPreviewError(false);
        }
      })
      .catch(() => {
        /* The immutable plan is still valid; preview is explanatory only. */
      });
    return () => {
      active = false;
    };
  }, [pending, guard]);

  const fetchCatalog = useCallback(async () => {
    const [r, p, g, c] = await Promise.all([getRewards(), getPolls(), getTargets(), getChannels()]);
    return { r, p, g, c };
  }, []);
  const showCatalog = useCallback((fresh: Awaited<ReturnType<typeof fetchCatalog>>) => {
    setRewards((old) => mergeById(old, fresh.r));
    setPolls((old) =>
      mergeById(
        old,
        fresh.p.map((p) => ({
          ...p,
          options: mergeById(old.find((o) => o.id === p.id)?.options ?? [], p.options),
        })),
      ),
    );
    setTargets((old) => mergeById(old, fresh.g));
    setChannels(fresh.c.filter((c) => c.is_active));
    setLoading(false);
  }, []);
  const repair = useCallback((d: DraftPledge, fresh: Awaited<ReturnType<typeof fetchCatalog>>) => {
    const changes: string[] = [];
    const channel = fresh.c.find((c) => c.id === d.channelId && c.is_active);
    const availableChannel = !!channel;
    if (d.channelId && !availableChannel)
      changes.push(
        'Stream is no longer available. Choose a stream; shared selections and your amount are kept.',
      );
    // ADR-0012: the Channel's own items, or shared items of its Event (null: shared only).
    const scope = channel ?? null;
    const now = Date.now();
    const selections: DraftSelection[] = [];
    for (const item of d.selections) {
      let next = { ...item };
      let reason = '';
      if (item.channel_id && item.channel_id !== channel?.id) reason = 'Stream item removed';
      else if (item.kind === 'REWARD') {
        const r = fresh.r.find((r) => r.id === item.target_id);
        const v = item.variant_id ? r?.variants?.find((v) => v.id === item.variant_id) : null;
        const fundable = r && rewardEligibility(asReward(r), scope, item.quantity ?? 1);
        if (!r || !fundable || (!fundable.ok && fundable.reason !== 'sold_out'))
          reason = 'No longer available';
        else if (item.variant_id && (!v || v.is_active === false)) reason = 'No longer available';
        else if (!item.variant_id && sellableUnits(r).some((u) => u.variant))
          reason = 'Choose an option';
        else {
          // The stepper ceiling: stock, the per-donation cap and the donor's
          // remaining per-account allowance (#67).
          const ceiling = stepperMax(r, v, siblingQuantity(selections, r.id, item.variant_id));
          const quantity = Math.min(item.quantity ?? 1, ceiling);
          if (quantity === 0)
            reason = effectiveStock(r, v) <= 0 ? 'Sold out' : 'Reward limit reached';
          else {
            if (quantity !== (item.quantity ?? 1))
              changes.push(`${item.label ?? item.target_id}: quantity reduced to ${quantity}`);
            if (r.cost_cents !== item.unit_price_cents || r.type !== item.reward_type)
              changes.push(`${item.label ?? item.target_id}: current price/type applied`);
            next = {
              ...next,
              quantity,
              unit_price_cents: r.cost_cents,
              reward_type: r.type,
              amount_cents: r.cost_cents * quantity,
              label: rewardLineLabel(r, v),
              channel_id: r.channel_id ?? null,
            };
            if (next.amount_cents < 100) reason = 'Below the $1 selection minimum';
          }
        }
      } else if (item.kind === 'TARGET') {
        const g = fresh.g.find((g) => g.id === item.target_id);
        if (!g || !targetEligibility(asTarget(g), scope).ok) reason = 'Target closed or deleted';
        else next = { ...next, label: g.title, channel_id: g.channel_id ?? null };
      } else {
        const p = fresh.p.find((p) => p.id === item.poll_id);
        if (!p || !pollEligibility(asPoll(p), scope, now).ok) reason = 'Poll closed or deleted';
        else if (item.kind === 'POLL_VOTE') {
          const o = p.options.find((o) => o.id === item.target_id);
          if (!o || !pollOptionEligibility({ poll_id: p.id, status: o.status ?? '' }, p.id).ok)
            reason = 'Option rejected or deleted';
          else next = { ...next, label: o.label, channel_id: p.channel_id ?? null };
        } else if (!pollEligibility(asPoll(p), scope, now, { customEntry: true }).ok)
          reason = 'Write-ins closed';
        else next.channel_id = p.channel_id ?? null;
      }
      if (reason) changes.push(`${item.label ?? item.target_id}: ${reason}`);
      else selections.push(next);
    }
    return {
      next: { ...d, selections, channelId: availableChannel ? d.channelId : null },
      changes,
    };
  }, []);

  /**
   * Refreshes the catalog and repairs the draft against it. A `silent` refresh
   * is the timer's: it owns no UI state, so it never disables an input (which
   * would blur a donor typing on the review), never drops a keystroke, and
   * never hides a ready review. A user operation (`flight`) still blocks it,
   * and the draft's own revision guard keeps typed fields out of the repair.
   */
  const loadEditable = useCallback(
    async (reviewing = false, silent = false) => {
      if (current.current?.pendingToken || flight.current) return;
      // A foreground refresh supersedes a silent one; two of the same kind never
      // overlap.
      if (catalogFlight.current && (silent || catalogLock.current)) return;
      const valid = guard();
      const d = current.current;
      const loadEpoch = epoch.current;
      const request = ++catalogRequest.current;
      const stillCurrent = () => request === catalogRequest.current;
      catalogFlight.current = true;
      catalogLock.current = !silent;
      if (!silent) {
        setBusy(true);
        if (reviewing) {
          setReviewReady(false);
          setError('');
        }
      }
      try {
        const fresh = await fetchCatalog();
        const balance =
          reviewing && isSessionActive() ? (await getDonor()).balance_remaining : null;
        const previewChannel = d?.channelId;
        let preview: DefaultTargetPreview | null = null;
        if (reviewing && previewChannel) {
          try {
            preview = await getDefaultTargetPreview(previewChannel);
          } catch {
            /* explanatory, not a funding guarantee */
          }
        }
        if (!stillCurrent()) return;
        showCatalog(fresh);
        // A local edit while this refresh was in flight wins: the catalog above
        // still lands, but nothing below may touch the donor's draft.
        if (!valid()) return;
        if (reviewing) {
          setWallet(balance);
          setDefaultTarget(preview?.target ?? null);
          setDefaultTargetChain(preview?.chain ?? []);
          setPreviewError(!!previewChannel && !preview);
          setReviewReady(true);
        }
        if (d) {
          const { next, changes } = repair(d, fresh);
          if (changes.length) {
            setNotices((old) => [...old, ...changes]);
            setCorrectedPlan(null);
            // Background repairs cannot waive an outstanding server reconfirmation.
          }
          if (changes.length || (reviewing && d.lastStep !== 'review'))
            store({
              ...next,
              lastStep: reviewing ? 'review' : d.lastStep,
              updatedAt: Math.max(Date.now(), d.updatedAt + 1),
            });
        }
      } catch (e) {
        if (valid() && stillCurrent()) {
          setError(apiErrorMessage(e, 'Could not refresh the review. Try again before paying.'));
          setLoading(false);
        }
      } finally {
        // Only the newest refresh releases the catalog lock and the UI it
        // acquired; a silent one never acquired the UI.
        if (request === catalogRequest.current) {
          catalogFlight.current = false;
          catalogLock.current = false;
          if (!silent && mounted.current && epoch.current === loadEpoch) setBusy(false);
        }
      }
      // loadEpoch belongs to this invocation, not to a draft which repair just revised.
    },
    [guard, fetchCatalog, showCatalog, repair, store],
  );

  const refreshEditable = useCallback(
    () => loadEditable(current.current?.lastStep === 'review'),
    [loadEditable],
  );

  // No catalog fetch/repair may run while a token is unresolved, including TTL.
  useEffect(() => {
    if (draft?.pendingToken) return;
    void loadEditable(draft?.lastStep === 'review');
    const timer = setInterval(() => {
      if (!current.current?.pendingToken && !flight.current)
        void loadEditable(current.current?.lastStep === 'review', true);
    }, INCENTIVES_POLL_MS);
    return () => clearInterval(timer);
    // Local edits do not restart the catalog request; cross-tab revisions do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.id, draft?.pendingToken, externalRevision, loadEditable]);

  const selectedChannelId = draft?.channelId ?? channelId;
  /** ADR-0012: an item is offered on a Channel when it is its own, or shared in its Event. */
  const availableOn = useCallback(
    (
      row: { channel_id?: string | null; event_id: string } | undefined,
      id: string | null | undefined,
    ) => {
      const channel = channels.find((c) => c.id === id);
      return (
        !!row &&
        !!channel &&
        isAvailableOn({ channel_id: row.channel_id ?? null, event_id: row.event_id }, channel)
      );
    },
    [channels],
  );
  const rewards = useMemo(
    () => allRewards.filter((r) => availableOn(r, selectedChannelId)),
    [allRewards, availableOn, selectedChannelId],
  );
  const polls = useMemo(
    () => allPolls.filter((p) => availableOn(p, selectedChannelId)),
    [allPolls, availableOn, selectedChannelId],
  );
  const targets = useMemo(
    () => allTargets.filter((g) => availableOn(g, selectedChannelId)),
    [allTargets, availableOn, selectedChannelId],
  );
  /** The catalog row a selection refers to, for its Channel and Event. */
  const catalogRow = useCallback(
    (item: DraftSelection) =>
      item.kind === 'REWARD'
        ? allRewards.find((r) => r.id === item.target_id)
        : item.kind === 'TARGET'
          ? allTargets.find((g) => g.id === item.target_id)
          : allPolls.find((p) => p.id === item.poll_id),
    [allRewards, allTargets, allPolls],
  );
  /** A selection stays on a Channel switch only when the new Channel offers it. */
  const keepsOn = useCallback(
    (item: DraftSelection, id: string) => {
      const row = catalogRow(item);
      return row ? availableOn(row, id) : !item.channel_id || item.channel_id === id;
    },
    [catalogRow, availableOn],
  );
  const selections = draft?.selections ?? [];
  const { flags } = useFeatureFlags();
  const plan = useMemo(() => {
    if (pending?.format === 'POOLED') return pending.plan;
    if (correctedPlan) return correctedPlan;
    if (!draft) return null;
    try {
      // The automatic poll pick (#585) is computed with the shared rule from
      // this catalog's live votes and the public flags — the server recomputes
      // it at createPledge and the exact comparison ties the two together.
      const pickPolls: AutoPickPoll[] = allPolls.map((poll) => ({
        id: poll.id,
        title: poll.title,
        is_active: poll.is_active !== false,
        ends_at: poll.ends_at ?? null,
        channel_id: poll.channel_id ?? null,
        event_id: poll.event_id,
        allow_custom_entries: !!poll.allow_custom_entries,
        options: (poll.options ?? []).map((option) => ({
          id: option.id,
          label: option.label,
          votes_cents: option.votes_cents,
          status: option.status ?? 'ACTIVE',
        })),
      }));
      return planPledge({
        pledge_amount_cents: draft.amountCents,
        available_wallet_cents: wallet,
        auto_opt_out: draft.autoOptOut,
        auto_poll_pick: planAutoPollPick({
          pledge_amount_cents: draft.amountCents,
          has_poll_selection: draft.selections.some(
            (item) => item.kind === 'POLL_VOTE' || item.kind === 'POLL_CUSTOM',
          ),
          comment_present: draft.comment.trim().length > 0,
          flags,
          polls: pickPolls,
          channel: channels.find((channel) => channel.id === draft.channelId) ?? null,
        }),
        selections: draft.selections.map((i, index): PledgeSelection => ({
          ...i,
          insertion_order: i.insertion_order ?? index,
        })),
      });
    } catch {
      return null;
    }
  }, [pending, correctedPlan, draft, wallet, flags, allPolls, channels]);

  const selectChannel = useCallback(
    (id: string, path = '/donate', eventSlug: string | null = null) => {
      if (current.current?.pendingToken || flight.current || catalogLock.current) return;
      const next = { id, path, eventSlug };
      if (id !== channelRef.current && current.current?.selections.some((i) => !keepsOn(i, id))) {
        setPendingChannel(next);
        return;
      }
      channelRef.current = id;
      setChannelId(id);
      routeRef.current = { path, eventSlug };
      if (current.current && (id !== current.current.channelId || path !== current.current.path))
        edit({ channelId: id, path, eventSlug });
    },
    [edit, keepsOn],
  );
  const confirmChannelSwitch = useCallback(() => {
    if (!pendingChannel || current.current?.pendingToken || flight.current || catalogLock.current)
      return;
    const { id, path, eventSlug } = pendingChannel;
    edit({
      channelId: id,
      path,
      eventSlug,
      selections: current.current?.selections.filter((i) => keepsOn(i, id)) ?? [],
    });
    channelRef.current = id;
    setChannelId(id);
    routeRef.current = { path, eventSlug };
    setPendingChannel(null);
  }, [pendingChannel, edit, keepsOn]);
  /** Event switch (#403): the amount and donor identity carry over into the new
   * Event; the old Event's Channel and every selection — shared ones included,
   * ADR-0012 — are removed, with one notice naming what was removed. A pending
   * pledge is immutable and never switches; nor does a draft while an operation
   * is in flight. Returns whether the switch applied, so the caller commits the
   * new Event only then. */
  const switchEvent = useCallback(
    (fromEventName: string) => {
      const d = current.current;
      if (d?.pendingToken || flight.current || catalogLock.current) return false;
      if (!d) return true;
      const hadSelections = d.selections.length > 0;
      edit({ channelId: null, selections: [], eventSlug: null, path: '/donate' });
      // The new Event has its own polls: the old Event's typed amounts go with
      // its picks (#576 decision 7).
      setPollStaging({});
      setTargetAmounts({});
      setOpenCards({});
      if (hadSelections)
        setNotices((old) => [...old, `Selections from ${fromEventName} were removed.`]);
      return true;
    },
    [edit],
  );
  const confirmAmount = useCallback(
    (amount: number, step: DraftStep) => {
      if (
        !Number.isSafeInteger(amount) ||
        amount < 100 ||
        amount > 2147483647 ||
        current.current?.pendingToken ||
        flight.current ||
        catalogLock.current ||
        !channelRef.current
      )
        return;
      if (current.current) edit({ amountCents: amount, lastStep: step });
      else {
        store({
          id: crypto.randomUUID(),
          updatedAt: Date.now(),
          amountCents: amount,
          selections: [],
          channelId: channelRef.current,
          ...routeRef.current,
          comment: '',
          displayName: localStorage.getItem(NAME_KEY) ?? '',
          lastStep: step,
          // The donate page opens on its first category.
          tab: CATEGORY_TABS[0]!.tab,
          pendingToken: null,
          autoOptOut: { poll: false, target: false },
        });
      }
      if (step === 'review') void loadEditable(true);
    },
    [edit, store, loadEditable],
  );
  const addSelection = useCallback(
    (item: DraftSelection) => {
      const d = current.current;
      if (!d || d.pendingToken || flight.current || catalogLock.current) return;
      const reward = allRewards.find((r) => r.id === item.target_id);
      const row = catalogRow(item);
      if (!availableOn(row, d.channelId)) return;
      const scope = row?.channel_id;
      const old = d.selections.find(
        (i) =>
          i.kind === item.kind &&
          i.target_id === item.target_id &&
          i.poll_id === item.poll_id &&
          sameVariant(i.variant_id, item.variant_id),
      );
      const next = {
        ...item,
        channel_id: scope ?? null,
        insertion_order:
          old?.insertion_order ??
          Math.max(-1, ...d.selections.map((i) => i.insertion_order ?? 0)) + 1,
        ...(item.kind === 'REWARD' && reward
          ? {
              unit_price_cents: reward.cost_cents,
              reward_type: reward.type,
              quantity: item.quantity ?? old?.quantity ?? 1,
              amount_cents: reward.cost_cents * (item.quantity ?? old?.quantity ?? 1),
            }
          : {}),
      };
      edit({
        selections: old ? d.selections.map((i) => (i === old ? next : i)) : [...d.selections, next],
      });
    },
    [allRewards, catalogRow, availableOn, edit],
  );
  const removeSelection = useCallback(
    (kind: DraftSelection['kind'], id: string, variantId?: string | null) =>
      edit({
        selections:
          current.current?.selections.filter(
            (i) => i.kind !== kind || i.target_id !== id || !sameVariant(i.variant_id, variantId),
          ) ?? [],
      }),
    [edit],
  );
  const changeQuantity = useCallback(
    (id: string, delta: number, variantId?: string | null) => {
      const item = current.current?.selections.find(
        (i) => i.kind === 'REWARD' && i.target_id === id && sameVariant(i.variant_id, variantId),
      );
      const reward = allRewards.find((r) => r.id === id);
      if (!item || !reward) return;
      const quantity = (item.quantity ?? 1) + delta;
      if (quantity === 0) {
        removeSelection('REWARD', id, variantId);
        return;
      }
      // The stepper ceiling: stock, per-donation cap and the donor's remaining
      // per-account allowance (#67).
      if (
        quantity >
        stepperMax(
          reward,
          item.variant_id ? reward.variants?.find((v) => v.id === item.variant_id) : null,
          siblingQuantity(current.current?.selections ?? [], id, item.variant_id),
        )
      )
        return;
      addSelection({ ...item, quantity });
    },
    [allRewards, removeSelection, addSelection],
  );

  // The whole catalog, not the selected Stream's part of it: a link to another
  // Stream's incentive must find it.
  const linkedChannelId = useCallback(
    (params: URLSearchParams) =>
      allRewards.find((r) => r.id === params.get('reward'))?.channel_id ??
      allPolls.find((p) => p.id === params.get('poll'))?.channel_id ??
      allTargets.find((g) => g.id === (params.get('target') ?? params.get('goal')))?.channel_id ??
      null,
    [allRewards, allPolls, allTargets],
  );
  const prefillFromLink = useCallback(
    (params: URLSearchParams): string | null => {
      const d = current.current;
      if (d?.pendingToken || flight.current || catalogLock.current) return null;
      let item: DraftSelection | null = null;
      const r = allRewards.find((r) => r.id === params.get('reward'));
      const p = allPolls.find((p) => p.id === params.get('poll'));
      const g = allTargets.find((g) => g.id === (params.get('target') ?? params.get('goal')));
      if (params.has('reward')) {
        if (!r || !rewardEligibility(asReward(r), undefined).ok)
          return 'That reward is no longer available.';
        // Unit identity (#67): a share link names the variant by its options_key.
        // A variant reward without a matching variant never creates a
        // variant-less line — the donor picks the option on the reward card.
        const variant = params.get('variant')
          ? (r.variants?.find(
              (v) => v.options_key === params.get('variant') && v.is_active !== false,
            ) ?? null)
          : null;
        if (sellableUnits(r).some((u) => u.variant) && !variant)
          return 'Choose an option for that reward, then add it.';
        // Cap check (#67): stock, per-donation cap and per-account quota.
        if (effectiveStock(r, variant) <= 0) return 'That reward is no longer available.';
        if (stepperMax(r, variant) < 1) return 'You have reached the limit for that reward.';
        item = {
          kind: 'REWARD',
          target_id: r.id,
          variant_id: variant?.id ?? null,
          amount_cents: r.cost_cents,
          label: rewardLineLabel(r, variant),
          channel_id: r.channel_id,
        };
      } else if (params.has('poll') && params.has('option')) {
        const o = p?.options.find(
          (o) =>
            o.id === params.get('option') &&
            pollOptionEligibility({ poll_id: p.id, status: o.status ?? '' }, p.id).ok,
        );
        if (!p || !o || !pollEligibility(asPoll(p), undefined).ok)
          return 'That poll option is no longer available.';
        item = {
          kind: 'POLL_VOTE',
          target_id: o.id,
          poll_id: p.id,
          variant_id: null,
          amount_cents: Math.round(Number(params.get('amount') ?? DEFAULT_VOTE_AMOUNT) * 100),
          label: o.label,
          channel_id: p.channel_id,
        };
      } else if (params.has('target') || params.has('goal')) {
        if (!g || !targetEligibility(asTarget(g), undefined).ok)
          return 'That target is no longer available.';
        item = {
          kind: 'TARGET',
          target_id: g.id,
          variant_id: null,
          amount_cents: Math.round(Number(params.get('amount') ?? DEFAULT_TARGET_AMOUNT) * 100),
          label: g.title,
          channel_id: g.channel_id,
        };
      }
      if (!item) return null;
      if (!Number.isSafeInteger(item.amount_cents) || item.amount_cents < 100)
        return 'Minimum selection amount is $1.00.';
      if (!d) {
        if (item.channel_id && item.channel_id !== channelRef.current)
          selectChannel(item.channel_id);
        return null;
      }
      const key = `${item.kind}:${unitKey(item.target_id, item.variant_id ?? null)}`;
      if (consumedLinks.current.has(key)) return null;
      if (item.channel_id && item.channel_id !== d.channelId) {
        selectChannel(item.channel_id);
        return 'Confirm the stream switch, then apply this link.';
      }
      consumedLinks.current.add(key);
      addSelection(item);
      return null;
    },
    [allRewards, allPolls, allTargets, selectChannel, addSelection],
  );

  const checkout = useCallback(async () => {
    const d = current.current;
    if (
      !d ||
      d.pendingToken ||
      flight.current ||
      !d.channelId ||
      !plan ||
      !reviewReady ||
      corrected ||
      Object.values(plan.overage_cents).some((v) => v > 0)
    )
      return;
    if (d.comment.length > 500 || d.displayName.length > 60) {
      setError('Message maximum 500 characters; Display name maximum 60 characters.');
      return;
    }
    const valid = guard();
    const operationEpoch = epoch.current;
    flight.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await createPledge({
        pledge_amount_cents: d.amountCents,
        draft_id: d.id,
        plan,
        auto_opt_out: d.autoOptOut,
        channel_id: d.channelId,
        email: email.trim() || undefined,
        comment: d.comment.trim() || undefined,
        display_name: d.displayName.trim() || undefined,
        items: d.selections.map((i) => ({
          kind: i.kind,
          target_id: i.target_id,
          amount_cents: i.amount_cents,
          quantity: i.quantity,
          insertion_order: i.insertion_order,
          poll_id: i.poll_id,
          variant_id: i.variant_id ?? null,
          data: i.data,
        })),
      });
      if (!valid()) return;
      localStorage.setItem(EMAIL_KEY, email.trim());
      localStorage.setItem(NAME_KEY, d.displayName.trim());
      store({
        ...d,
        pendingToken: result.pledge_token,
        lastStep: 'review',
        updatedAt: Math.max(Date.now(), d.updatedAt + 1),
      });
      applyPayment(result);
      if (result.checkout_error) setError(result.checkout_error);
      // Persist the token BEFORE leaving this page. Never clear on checkout.
      if (result.payment_state === 'OPEN' && result.can_continue && result.donate_url)
        window.location.assign(result.donate_url);
    } catch (e) {
      if (!valid()) return;
      const data = (e as { response?: { status?: number; data?: { plan?: PledgePlan } } }).response;
      if (data?.status === 409 && data.data?.plan) {
        const nextPlan = data.data.plan;
        const repaired = nextPlan.selections.map((i) => ({
          ...i,
          poll_id: i.poll_id ?? undefined,
          data: i.data as DraftSelection['data'],
          label:
            d.selections.find((o) => o.kind === i.kind && o.target_id === i.target_id)?.label ??
            i.label ??
            i.target_id,
          channel_id:
            d.selections.find((o) => o.kind === i.kind && o.target_id === i.target_id)
              ?.channel_id ?? null,
        }));
        const changes: string[] = [];
        for (const old of d.selections) {
          const next = nextPlan.selections.find(
            (i) =>
              i.insertion_order === old.insertion_order &&
              i.kind === old.kind &&
              i.target_id === old.target_id,
          );
          const label = old.label ?? old.target_id;
          if (!next) changes.push(`${label}: removed in corrected server review`);
          else {
            if (next.quantity !== (old.quantity ?? 1))
              changes.push(`${label}: server quantity changed to ${next.quantity}`);
            if (
              old.kind === 'REWARD' &&
              (next.unit_price_cents !== old.unit_price_cents ||
                next.reward_type !== old.reward_type)
            )
              changes.push(`${label}: server current price/type applied`);
            if (old.kind !== 'REWARD' && next.amount_cents !== old.amount_cents)
              changes.push(`${label}: server amount changed`);
          }
        }
        setNotices((old) => [...old, ...changes]);
        // A changed automatic pick (#585) is silent in the per-row notices; name
        // it so the donor knows why the corrected review differs. The comment
        // rules still update the shown rows live (PledgeReview), so a typed
        // comment never waives the correction itself.
        const shownPick = plan.auto_poll_pick;
        const correctedPick = nextPlan.auto_poll_pick;
        if (
          (shownPick?.option_id ?? null) !== (correctedPick?.option_id ?? null) ||
          (shownPick?.amount_cents ?? null) !== (correctedPick?.amount_cents ?? null)
        )
          setNotices((old) => [...old, 'The automatic pick was updated in the corrected review']);
        store({ ...d, selections: repaired, updatedAt: Math.max(Date.now(), d.updatedAt + 1) });
        setCorrectedPlan(nextPlan);
        setCorrected(true);
      }
      setError(apiErrorMessage(e, 'Could not confirm your pledge. Retry with this same draft.'));
    } finally {
      if (mounted.current && epoch.current === operationEpoch) {
        flight.current = false;
        setBusy(false);
      }
    }
  }, [plan, reviewReady, corrected, email, guard, store, applyPayment]);

  const value: DraftContextValue = {
    draft,
    selections,
    rewards,
    polls,
    targets: targets,
    channels,
    loading,
    selectedChannelId,
    pendingChannelId: pendingChannel?.id ?? null,
    selectChannel,
    confirmChannelSwitch,
    cancelChannelSwitch: () => setPendingChannel(null),
    switchEvent,
    confirmAmount,
    setStep: (step) => edit({ lastStep: step }),
    setTab: (tab) => edit({ tab }),
    addSelection,
    removeSelection,
    incrementRewardQuantity: (id, variantId) => changeQuantity(id, 1, variantId),
    decrementRewardQuantity: (id, variantId) => changeQuantity(id, -1, variantId),
    email,
    setEmail,
    setComment: (comment) => edit({ comment }),
    setDisplayName: (displayName) => edit({ displayName }),
    setAutoOptOut: (category, optedOut) => {
      const d = current.current;
      if (d) edit({ autoOptOut: { ...d.autoOptOut, [category]: optedOut } });
    },
    pollStaging,
    setPollStaging,
    targetAmounts,
    setTargetAmounts,
    openCards,
    setOpenCards,
    plan,
    notices,
    error,
    busy,
    reviewReady,
    pending,
    paymentChecking,
    success,
    acknowledgeSuccess,
    defaultTarget,
    defaultTargetChain,
    previewError,
    corrected,
    confirmCorrected: () => {
      setCorrected(false);
      setError('');
    },
    review: () => loadEditable(true),
    refreshEditable,
    checkout,
    checkPayment,
    editPending,
    continuePayment,
    prefillFromLink,
    linkedChannelId,
    paymentObserver,
  };
  return <DraftContext.Provider value={value}>{children}</DraftContext.Provider>;
}
