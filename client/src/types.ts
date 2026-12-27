import type {
  AuctionStatus,
  DonationStatus,
  PledgePlan,
  PoolCategory,
  Role,
  UnusedCategory,
  WebhookMessageType,
} from '@dono/shared';

export type { AuctionStatus, PoolCategory, Role, UnusedCategory, WebhookMessageType };

// Shared client-side domain types. These describe the JSON shapes returned by
// the server API as consumed by the React pages. Fields are intentionally
// limited to what the UI actually reads.

/** Extract a human-readable error string from an axios error (or anything). */
export function apiErrorMessage(e: unknown, fallback: string): string {
  if (typeof e === 'object' && e !== null && 'response' in e) {
    const resp = (e as { response?: { data?: { error?: unknown } } }).response;
    const err = resp?.data?.error;
    if (typeof err === 'string') return err;
  }
  return fallback;
}

/** True for MODERATOR and ADMIN (admin implies moderator access). */
export function hasModeratorAccess(role: Role | string | null | undefined): boolean {
  return role === 'MODERATOR' || role === 'ADMIN';
}

/** True for ADMIN only. */
export function hasAdminAccess(role: Role | string | null | undefined): boolean {
  return role === 'ADMIN';
}

export interface Donor {
  id: string;
  email: string;
  balance_remaining: number;
  total_donated: number;
  role?: Role;
  is_frozen?: boolean;
}

/** Donor identity returned by the GET /api/auth/session probe (issue #135). */
export type SessionDonor = Pick<Donor, 'id' | 'email' | 'balance_remaining' | 'role'>;

/**
 * GET /api/auth/session response. The probe always answers 200 — a missing
 * session is the expected logged-out answer, never an error (issue #135).
 */
export type SessionInfo = { authenticated: false } | { authenticated: true; donor: SessionDonor };

export interface DonationRecord {
  id: string;
  amount_cents: number;
  comment?: string | null;
  donor_name?: string | null;
  created_at: string;
  donor?: { email?: string } | null;
  // Which Channel this donation was routed to, or null/absent while unassigned.
  // Only incentives are shared; an unassigned donation has no routing yet.
  channel?: { id: string; name: string } | null;
}

export interface RewardSummary {
  title: string;
  cost_cents: number;
  type?: string;
}

export interface RewardClaim {
  id: string;
  status: string;
  amount_cents: number;
  claim_data?: unknown;
  created_at?: string;
  reward: RewardSummary;
  /** The claimed variant's options JSON (#67); null for variant-less rewards. */
  variant?: { options: string } | null;
  donor?: { email?: string } | null;
}

export interface WalletPollVote {
  id: string;
  amount_cents: number;
  reversed_at?: string | null;
  created_at: string;
  poll: { title: string };
  poll_option: { label: string; status?: string };
}

export interface WalletContribution {
  id: string;
  amount_cents: number;
  reversed_at?: string | null;
  created_at: string;
  target: { title: string };
}

export interface WalletCustomEntry {
  id: string;
  label: string;
  status: string;
  created_at: string;
  poll: { title: string };
  option?: { votes_cents: number; status: string } | null;
}

export interface WalletBid {
  id: string;
  amount_cents: number;
  status: string;
  created_at: string;
  auction: { title: string; status: string };
}

export interface WalletAuctionOffer {
  id: string;
  amount_cents: number;
  checkout_url?: string | null;
  expires_at: string;
  auction: { title: string };
}

export interface WalletAuctionWin {
  id: string;
  winning_bid_cents: number;
  status: string;
  created_at: string;
  auction: { title: string };
}

export interface DonorWallet extends Donor {
  donations: DonationRecord[];
  reward_claims: RewardClaim[];
  poll_votes: WalletPollVote[];
  fund_contributions: WalletContribution[];
  custom_entries: WalletCustomEntry[];
  bids?: WalletBid[];
  auction_offers?: WalletAuctionOffer[];
  auction_wins?: WalletAuctionWin[];
}

export interface IncentiveAllocation {
  allocated_cents?: number;
  allocated_source_cents?: { donor: number; auto: number; moderator: number };
  live_count?: number;
}
export interface Reward extends IncentiveAllocation {
  id: string;
  title: string;
  description?: string | null;
  type: string;
  cost_cents: number;
  quantity_total: number | null;
  quantity_claimed: number;
  /** JSON string [{name,values}] — the editable variant definition (#67). */
  option_sets?: string | null;
  /** Units of one (reward, variant) per donation; null = uncapped (#67). */
  max_per_donation?: number | null;
  /** Live units of one (reward, variant) per donor, lifetime; null = uncapped (#67). */
  max_per_account?: number | null;
  /** The signed-in donor's remaining per-account allowance for the variant-less
   *  unit (GET /rewards only; variant rows carry their own) (#67). */
  remaining_per_account?: number | null;
  /** Sellable variant rows (#67); empty/absent = variant-less reward. */
  variants?: RewardVariant[];
  is_active?: boolean;
  custom_type_label?: string | null;
  image_url?: string | null;
  channel_id?: string | null;
  /** Owning Event (ADR-0012); a shared incentive has no Channel. */
  event_id: string;
}

/** One sellable (reward, option combination): its own draft pledge line (#67). */
export interface RewardVariant {
  id: string;
  /** JSON string {"size":"Large","color":"Black"}. */
  options: string;
  /** Canonical variant identity, sorted "color=Black|size=Large" (#67). */
  options_key: string;
  sort_order?: number;
  /** Sub-cap layered ON Reward.quantity_total (both enforced); null = shared pool only. */
  quantity_total: number | null;
  quantity_claimed: number;
  is_active?: boolean;
  remaining_per_account?: number | null;
}

export interface PollOption {
  id: string;
  label: string;
  image_url?: string | null;
  votes_cents: number;
  status?: string;
  custom_entry_id?: string | null;
}

export interface Poll extends IncentiveAllocation {
  id: string;
  title: string;
  description?: string | null;
  options: PollOption[];
  total_votes_cents: number;
  ends_at?: string | null;
  is_active?: boolean;
  allow_custom_entries?: boolean;
  max_entry_chars?: number | null;
  auto_approve?: boolean;
  custom_entries?: CustomEntry[];
  channel_id?: string | null;
  /** Owning Event (ADR-0012); a shared incentive has no Channel. */
  event_id: string;
}

export interface CustomEntry {
  id: string;
  label: string;
  status: string;
  option?: { status: string; votes: { amount_cents: number }[] } | null;
}

export interface Target extends IncentiveAllocation {
  id: string;
  title: string;
  description?: string | null;
  current_cents: number;
  target_cents: number;
  is_complete?: boolean;
  is_active?: boolean;
  channel_id?: string | null;
  /** Owning Event (ADR-0012); a shared incentive has no Channel. */
  event_id: string;
}

/** A named amount on the Money total of an Event or one Channel (#499). Not an incentive. */
export interface Milestone {
  id: string;
  title: string;
  amount_cents: number;
  is_active: boolean;
  /** null: the Event's own milestone, measured against the Event's Money total. */
  channel_id: string | null;
  event_id: string;
  created_at?: string;
  updated_at?: string;
}

export interface Channel {
  id: string;
  name: string;
  slug: string;
  event_id: string;
  is_active: boolean;
  /** Crew Corner event slug for the donor-site schedule strip (#286). */
  schedule_slug?: string | null;
  /** Optional Crew Corner stream id for the donor-site schedule strip (#286). */
  schedule_stream_id?: number | null;
  /** Ordered own/shared target ids. Ineligible entries are preserved. */
  default_targets?: string[];
  default_target?: { id: string; title: string } | null;
  fallback_target?: { id: string; title: string } | null;
  has_eligible_default?: boolean;
}

/** A charity Event (a marathon, or a one-day stream event) that groups
 *  Channels. Only active Events are open for donations. */
export interface Event {
  id: string;
  name: string;
  slug: string;
  is_active: boolean;
  ended_at: string | null;
  ended_by: string | null;
  end_undone_at: string | null;
  end_undone_by: string | null;
  // Where donations that name no channel are routed. Required (and must be an
  // active channel of this event) before the event can be activated.
  primary_channel_id: string | null;
  // Admin-set seasonal theme override (#394); null = none (calendar fallback).
  theme: EventTheme | null;
  created_at: string;
  updated_at: string;
}

export interface UnusedAssignment {
  id: string;
  category: UnusedCategory;
  label: string;
  amount_cents: number;
  allocated_at: string | null;
  can_undo: boolean;
}
export interface UnusedDonation {
  id: string;
  donor_name: string | null;
  comment: string | null;
  created_at: string;
  channel_id: string | null;
  event: { id: string; name: string; ended_at: string | null } | null;
  unused_cents: Record<UnusedCategory, number>;
  /** Information only (#516): the donor removed this category's automatic money. */
  donor_removed: Record<UnusedCategory, boolean>;
  assignments: UnusedAssignment[];
}
export interface UnusedPicker {
  amount_cents: number;
  targets: {
    id: string;
    label: string;
    channel_id: string | null;
    before_cents: number;
    after_cents: number;
    target_cents: number | null;
  }[];
}
export interface EventEndPreview {
  event_id: string;
  slug: string;
  action: 'END' | 'UNDO_END';
  can_apply: boolean;
  blockers: string[];
  pool_credit_cents: Record<'reward' | 'poll' | 'target', number>;
  unshipped_physical_donations: number;
  open_pledges: number;
  requested_payment_refunds: number;
  consuming_assignments: {
    donation_id: string;
    category: UnusedCategory;
    assignment_ids: string[];
  }[];
}

/** Seasonal Event theme (#394): 'winter' or 'summer'; null = none (calendar fallback). */
export type EventTheme = 'winter' | 'summer';

/** Public view of an active Event with its active Channels (#115). Used by the
 *  /donate/<event>[/<channel>] link tree; internal fields are omitted. */
export interface PublicEvent {
  id: string;
  name: string;
  slug: string;
  primary_channel_id: string | null;
  /** Admin-set seasonal theme override (#394); null = none. */
  theme: EventTheme | null;
  channels: Channel[];
}

/** Stale-link resolver response (#398): a link target's owning Event identity. */
export type LookupKind = 'reward' | 'poll' | 'target' | 'auction' | 'channel';

export interface LookupResult {
  kind: LookupKind;
  id: string;
  event: {
    id: string;
    name: string;
    slug: string;
    is_active: boolean;
  };
}

export interface Auction {
  id: string;
  title: string;
  description?: string | null;
  type: string;
  custom_type_label?: string | null;
  image_url?: string | null;
  starting_price_cents: number;
  min_increment_cents: number;
  current_bid_cents: number | null;
  current_bidder_id?: string | null;
  min_next_bid_cents: number | null;
  ends_at: string;
  status: AuctionStatus;
  is_active?: boolean;
  channel_id?: string | null;
  event_id: string;
  is_current_highest_bidder?: boolean;
  bids?: { id: string; amount_cents: number; status: string; created_at: string }[];
}

export interface AuctionBid {
  id: string;
  auction_id: string;
  donor_id: string;
  amount_cents: number;
  rank?: number | null;
  status: string;
  created_at: string;
}

export interface AuctionOffer {
  id: string;
  auction_id: string;
  donor_id: string;
  bid_id: string;
  rank: number;
  amount_cents: number;
  checkout_url?: string | null;
  status: string;
  expires_at: string;
  emailed_at?: string | null;
}

export interface AuctionWin {
  id: string;
  auction_id: string;
  donor_id: string;
  winning_bid_cents: number;
  status: string;
  created_at: string;
  auction?: { title: string };
  donor?: { email?: string };
}

/** One slot of the schedule strip, from the Crew Corner published schedule (#148, #286). */
export interface ScheduleSlot {
  game: string;
  players: string;
}

/**
 * One acknowledgement candidate from GET /api/schedule (#250): an Event
 * donation of the last minute that counts toward money totals. `display_name`
 * already applies the D2/D5 mapping (blank or hidden reads "Anonymous"); the
 * donor's comment is never sent. `amount_cents` is integer cents.
 */
export interface ScheduleRecentDonation {
  id: string;
  display_name: string;
  amount_cents: number;
  created_at: string;
}

/**
 * GET /api/schedule result. Null slots mean the strip renders nothing (D6).
 * `recent_donations` is present only while the `donation-acknowledgements`
 * feature flag is on and the strip renders (D3/D11); it is the Event's
 * ack-eligible donations of the last minute (D8).
 */
export interface Schedule {
  live: ScheduleSlot | null;
  next: ScheduleSlot | null;
  recent_donations?: ScheduleRecentDonation[];
}

/** A browser-local donor selection. Live prices are revalidated before review. */
export interface DraftSelection {
  insertion_order?: number;
  channel_id?: string | null;
  unit_price_cents?: number | null;
  reward_type?: string | null;
  kind: 'REWARD' | 'POLL_VOTE' | 'TARGET' | 'POLL_CUSTOM';
  target_id: string;
  amount_cents: number;
  poll_id?: string;
  /** REWARD only: the RewardVariant this line claims (#67); null for the
   *  variant-less base unit. Distinct variants are distinct draft pledge lines.
   *  Always present (never undefined), matching PlannedSelection. */
  variant_id: string | null;
  label?: string;
  data?: Record<string, string> | { label: string };
  /** REWARD only: number of units this line claims. amount_cents is always
   *  the line total (unit cost_cents * quantity), never the unit price.
   *  Defaults to 1 when omitted. */
  quantity?: number;
}

export interface PledgeItem {
  id?: string;
  kind: string;
  target_id: string;
  amount_cents: number;
  poll_id?: string | null;
  variant_id: string | null;
  data?: string | null;
  quantity?: number;
  source?: 'donor' | 'auto';
  unit_price_cents?: number | null;
  confirmed_reward_type?: string | null;
}

export type PledgePaymentState =
  | 'READY'
  | 'OPEN'
  | 'PROCESSING'
  | 'UNKNOWN'
  | 'NON_PAYMENT'
  | 'FULFILLED'
  | 'LEGACY_PAID'
  | 'PAYMENT_REVIEW';

interface PledgeBase {
  comment: string | null;
  display_name: string | null;
  channel_id: string | null;
  /** Display name for read-only reviews; null when unassigned or the Channel is gone. */
  channel_name: string | null;
  /** The Event this donation's money goes to (#581), for the receipt's own
   *  Event; null when unassigned or the Channel is gone. */
  event_name: string | null;
  event_slug: string | null;
  payment_state: PledgePaymentState;
  can_edit: boolean;
  can_continue: boolean;
  read_only: boolean;
  admin_review_required: boolean;
  donate_url: string | null;
  has_checkout: boolean;
  pledge_token: string;
  status: string;
  expires_at: string;
  items: PledgeItem[];
}
export interface PooledPledge extends PledgeBase {
  format: 'POOLED';
  draft_id: string;
  pledge_amount_cents: number;
  wallet_applied_cents: number;
  new_money_cents: number;
  requires_shipping: boolean;
  plan: PledgePlan;
}
export interface LegacyPledge extends PledgeBase {
  format: 'LEGACY';
  total_cents: number;
  top_up_cents: number;
}
/** Legacy pledges can only be read; new POST responses never contain old totals. */
export type Pledge = PooledPledge | LegacyPledge;
export interface PledgeResult extends PooledPledge {
  checkout_error: string | null;
}

// ─── Admin/moderator shapes ───

// ─── Staff stats `event_totals` (#404) ───

/** One Channel row of the staff stats `event_totals` (lifetime money only). */
export interface EventTotalChannel {
  id: string;
  name: string;
  slug: string;
  is_active: boolean;
  money_cents: number;
  donations: number;
}
/**
 * One Event row of the staff stats `event_totals`, with its Channels beneath.
 * Admin stats carry `channels`; moderator stats omit the per-Channel breakdown.
 */
export interface EventTotal extends EventTotalChannel {
  channels?: EventTotalChannel[];
}

export interface AdminStats {
  total_raised_cents: number;
  donors: number;
  donations: number;
  claims: number;
  pledged_cents: number;
  wallet_credit_cents: { available: number; held: number };
  pledges: { open: number; overdue: number };
  payment_refunds: { requested: number; failed: number };
  channels: {
    id: string;
    name: string;
    slug: string;
    event_id: string;
    raised_cents: number;
    donations: number;
    pledged_cents: number;
    allocated_cents: { reward: number; poll: number; target: number };
    unused_pool_cents: { poll: number; target: number };
    pool_credit_cents: { reward: number; poll: number; target: number };
  }[];
  event_totals?: EventTotal[];
  shared: { allocated_cents: { reward: number; poll: number; target: number } };
}

export interface BlockedWord {
  id: string;
  word: string;
}

export interface StaffAllocation {
  id: string;
  label: string;
  channel: string;
  amount_cents: number;
  source: 'donor' | 'auto' | 'moderator';
  status?: string;
  allocated_by?: string | null;
  allocated_at?: string | null;
  recorded_amount_cents?: number;
  current_price_cents?: number;
  chargeback_flagged_at?: string | null;
}
export interface PoolAccounting {
  live_cents: number;
  outstanding_credit_cents: number;
  pool_credit_cents: number;
  unused_cents: number;
  used_cents: number;
}
/** The statuses a Wallet refund or a Chargeback moves a donation to. */
export type DonationReversalStatus = import('@dono/shared').DonationReversalStatus;
export interface DonationReversalPreview {
  donation_id: string;
  status: DonationReversalStatus;
  accounting: 'POOLED' | 'LEGACY';
  wallet_adjustment_cents: number;
  money_before_cents: number;
  money_after_cents: number;
  reversed_rows: Record<PoolCategory, number>;
  retained_claim_ids: string[];
  cleared_pool_credit_cents: Record<PoolCategory, number>;
  reversed_allocation_ids: Record<PoolCategory, string[]>;
  cleared_unused_cents: { poll: number; target: number };
}
export interface AdminDonationDetail extends AdminDonation {
  donor_id: string;
  external_id: string;
  pledge_amount_cents: number | null;
  wallet_applied_cents: number;
  allocations: Record<PoolCategory, StaffAllocation[]>;
  pools: Record<PoolCategory, PoolAccounting>;
  flags: string[];
  needs_attention: boolean;
  ended_target_changes: (PaymentRefundShrink['affected_targets'][number] & {
    payment_refund_id: string;
  })[];
  event: { id: string; name: string; ended_at: string | null } | null;
  action_disabled_reasons: Record<DonationReversalStatus, string | null>;
}
export interface AdminDonation {
  id: string;
  pledge_amount_cents?: number | null;
  wallet_applied_cents?: number;
  allocations?: Record<PoolCategory, StaffAllocation[]>;
  unused_cents?: { poll: number; target: number };
  flags?: string[];
  needs_attention?: boolean;
  amount_cents: number;
  donor_name?: string | null;
  comment?: string | null;
  created_at: string;
  donor?: { email?: string } | null;
  moderated?: boolean;
  moderated_at?: string | null;
  moderated_by?: string | null;
  // PRD-0002 §N2: hidden donations stay in the totals but are pulled from the
  // stream overlay until a moderator un-hides them (#116).
  hidden_from_overlay?: boolean;
  channel?: { id: string; name: string } | null;
  // Routing (#115). Both null means the donation arrived while no single event
  // was active — it stays unassigned until an admin assigns a channel.
  channel_id?: string | null;
  event_id?: string | null;
  status: DonationStatus;
  refund_id?: string | null;
  // Legacy moderator API compatibility only. Staff pages use current live
  // allocations, not immutable Pending-pledge choices or top_up_cents.
  pledge_items?: { kind: string; label: string; amount_cents: number }[];
  top_up_cents?: number | null;
}

export interface AdminClaim {
  id: string;
  amount_cents: number;
  donation_id: string | null;
  funding_donation_ids: string[];
  toggle_disabled_reason: string | null;
  chargeback_flagged_at: string | null;
  status: string;
  claim_data?: unknown;
  created_at: string;
  donor?: { email?: string } | null;
  // Own donation name first, including null. Only an unlinked claim uses the
  // donor's newest donation name. Never private email.
  donor_name?: string | null;
  /** The claimed variant's options JSON (#67); null for variant-less rewards. */
  variant?: { options: string } | null;
  reward?: {
    title?: string;
    type?: string;
    cost_cents?: number;
    channel_id?: string | null;
    /** Owning Event (ADR-0012), sent with the reward row. */
    event_id?: string;
  } | null;
}

export interface SpendRecord {
  id: string;
  donation_id?: string | null;
  source?: string;
  funding_donation_ids?: string[];
  amount_cents: number;
  reversed_at?: string | null;
  status?: string;
  reward?: { title?: string; cost_cents?: number } | null;
  target?: { title?: string } | null;
}

export interface BalanceAdjustment {
  id: string;
  amount_cents: number;
  type: string;
  reason?: string | null;
  balance_after_cents: number;
}

export interface AdminDonorSummary {
  id: string;
  email: string;
  total_donated: number;
  balance_remaining: number;
  is_frozen?: boolean;
}

export interface AdminDonorWallet {
  email?: string;
  balance_held_cents: number;
  pool_credits: {
    wallet_credit_cents: number;
    events: import('@dono/shared').CreditEventSummary[];
  };
  total_donated: number;
  balance_remaining: number;
  role?: Role;
  is_frozen?: boolean;
  donations?: DonationRecord[];
  reward_claims?: SpendRecord[];
  poll_votes?: SpendRecord[];
  fund_contributions?: SpendRecord[];
  balance_adjustments?: BalanceAdjustment[];
}

export interface WebhookEndpoint {
  id: string;
  url: string;
  // #127: responses never carry the signing secret or the AMQP password.
  has_secret: boolean;
  has_amqp_url: boolean;
  is_active: boolean;
  event_types: string[];
  verify_ssl: boolean;
  description: string | null;
  created_at: string;
  updated_at: string;
  destination_type: 'HTTP' | 'RABBITMQ';
  payload_format: 'NATIVE' | 'TILTIFY';
  // Password masked as `****`; null when absent or invalid.
  amqp_url: string | null;
  amqp_exchange: string;
  amqp_routing_key: string | null;
}

/** Create and rotate-secret disclose the secret once, on top of the safe shape. */
export interface WebhookDestinationWithSecret extends WebhookEndpoint {
  secret: string;
}

export interface WebhookDelivery {
  id: string;
  seq: number;
  message_id: string;
  event_type: string;
  status: string;
  attempts: number;
  next_attempt_at: string;
  last_status_code: number | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdminDonorList {
  donors: AdminDonorSummary[];
  total: number;
}

export type PaymentRefundStatus =
  'REQUESTED' | 'PENDING' | 'REQUIRES_ACTION' | 'SUCCEEDED' | 'FAILED' | 'RESOLVED';
export type PaymentRefundItemResolution =
  'RETURNED_OUTSIDE_APP' | 'WALLET_CREDIT' | 'SETTLED_BY_DISPUTE';
export type PaymentRefundShippingResolution = 'RETURNED_OUTSIDE_APP' | 'KEPT_BY_AGREEMENT';
export interface PaymentRefundRecord {
  id: string;
  donation_id: string;
  claim_id: string;
  item_cents: number;
  shipping_cents: number;
  status: PaymentRefundStatus;
  stripe_refund_id: string | null;
  /** JSON-encoded PaymentRefundShrink; null until accepted. */
  pool_shrink_data: string | null;
  failure_reason: string | null;
  resolution: 'REJECTED' | PaymentRefundItemResolution | null;
  shipping_resolution: PaymentRefundShippingResolution | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  accepted_at: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
  shipping_resolved_at: string | null;
  shipping_resolved_by: string | null;
}
export interface PaymentRefundList {
  records: PaymentRefundRecord[];
  total: number;
  offset: number;
  limit: number;
}
export interface PaymentRefundShrink {
  donation_id: string;
  claim_id: string;
  money_before_cents: number;
  money_after_cents: number;
  pledge_before_cents: number;
  pledge_after_cents: number;
  wallet_applied_cents: number;
  failed_payment_wallet_credit_cents: number;
  affected_targets: {
    category: 'poll' | 'target';
    target_id: string;
    poll_id: string | null;
    label: string;
    before_cents: number;
    after_cents: number;
    ended: boolean;
    completed: boolean;
  }[];
  categories: Record<
    'reward' | 'poll' | 'target',
    {
      before_cents: number;
      after_cents: number;
      unused_consumed_cents: number;
      reduced_cents: number;
    }
  >;
  components: {
    kind: 'claim' | 'vote' | 'contribution' | 'redemption' | 'credit';
    id: string;
    category: 'reward' | 'poll' | 'target';
    before_cents: number;
    after_cents: number;
    target_id: string | null;
    allocation_id: string | null;
    ended: boolean;
    completed: boolean;
    reduced_before_cents: number;
    reduced_after_cents: number;
  }[];
}
export type PaymentRefundPreview =
  | { eligible: false; reason: string; claim_id: string; donation_id: string | null }
  | {
      eligible: true;
      reason: null;
      claim_id: string;
      donation_id: string;
      item_cents: number;
      shipping_cents: number;
      money_before_cents: number;
      money_after_cents: number;
      pledge_before_cents: number;
      pledge_after_cents: number;
      wallet_applied_cents: number;
      pool_shrink: PaymentRefundShrink;
    };

export interface ReversalPreview {
  destinations: {
    destination:
      'Wallet credit' | 'Pool credit' | 'Unused pool money' | 'Expired reward Pool credit';
    category: PoolCategory;
    donation_id: string | null;
    credit_id: string | null;
    amount_cents: number;
  }[];
}

export interface RefundResult {
  success: boolean;
  refunded_count: number;
  refunded_cents: number;
}

export interface AdminPledgeItem {
  id: string;
  unit_price_cents: number | null;
  current_price_cents: number | null;
  label: string;
  kind: string;
  target_id: string;
  amount_cents: number;
  poll_id?: string | null;
  data?: string | null;
}

export interface AdminPledge {
  wallet_held_cents: number;
  format: 'POOLED' | 'LEGACY';
  pledge_amount_cents: number | null;
  new_money_cents: number | null;
  held_wallet_cents: number;
  wallet_hold_status: 'NONE' | 'HELD' | 'CONSUMED' | 'RELEASED';
  payment_status: string | null;
  checkout_session_status: string | null;
  non_payment_confirmed_at: string | null;
  reconciled_at: string | null;
  admin_review_required: boolean;
  /** Canonical outcome: late LEGACY cash is LEGACY_PAID while raw status stays EXPIRED. */
  payment_state: PledgePaymentState;
  overdue: boolean;
  shipping_cents: number | null;
  id: string;
  status: string;
  donor_email?: string | null;
  total_cents: number;
  items: AdminPledgeItem[];
  relay_client_key?: string | null;
  relay_key_id?: string | null;
  expires_at: string;
  created_at: string;
  fulfilled_by?: { id: string; donor?: { email?: string } | null; amount_cents: number } | null;
}

/** Generic editable form record used by admin/moderator CRUD modals. */
export type FormRecord = Record<string, string | number | boolean | null | undefined>;

export interface ModeratorStats {
  pending_entries: number;
  active_polls: number;
  total_rewards: number;
  total_targets: number;
  event_totals?: EventTotal[];
  unused_pool: {
    with_comment: { donations: number; cents: { poll: number; target: number } };
    all: { donations: number; cents: { poll: number; target: number } };
  };
}
