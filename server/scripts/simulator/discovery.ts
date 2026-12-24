/**
 * Discovery: read the public GET endpoints (#33) and build a synthetic-ref
 * catalog of currently-open incentives (#34). Synthetic refs (`r1`, `p2o3`, …)
 * decouple the reproducible decision log from server ids, so a log generated
 * once replays against a freshly reset demo DB where ids differ.
 *
 * "Currently-open" is the filter below, not just a description: an incentive
 * that can no longer accept money (a sold-out reward, a completed target, an
 * ended poll) is skipped here, so a long-lived demo does not spend the rest of
 * its runs re-picking items the server will always reject. Items discovered as
 * open can still close mid-run; those rejections stay useful outcomes.
 */
import type { Catalog } from './types.js';

interface HasId {
  id: string;
}
interface StockedRow {
  quantity_total?: number | null;
  quantity_claimed?: number | null;
  is_active?: boolean;
}
interface PollShape {
  id: string;
  channel_id?: string | null;
  is_active?: boolean;
  ends_at?: string | null;
  options: { id: string }[];
}
interface RewardShape {
  id: string;
  type: string;
  cost_cents: number;
  custom_type_label?: string | null;
  channel_id?: string | null;
  is_active?: boolean;
  /** Sellable variant rows (#67); absent/empty for a variant-less reward. */
  variants?: (StockedRow & { id: string })[];
  quantity_total?: number | null;
  quantity_claimed?: number | null;
}
interface TargetShape {
  id: string;
  channel_id?: string | null;
  is_active?: boolean;
  is_complete?: boolean;
  target_cents?: number;
  current_cents?: number;
}

/** Units one row can still sell: `null`/absent stock is unlimited. */
function stockLeft(row: StockedRow): number {
  if (row.quantity_total == null) return Infinity;
  return Math.max(0, row.quantity_total - (row.quantity_claimed ?? 0));
}

/** A reward is open while at least one sellable unit has stock (#67). */
function rewardIsOpen(reward: RewardShape): boolean {
  if (reward.is_active === false) return false;
  const pool = stockLeft(reward);
  const variants = reward.variants ?? [];
  if (!variants.length) return pool > 0;
  return variants.some(
    (variant) => variant.is_active !== false && Math.min(pool, stockLeft(variant)) > 0,
  );
}

/** A target is open while it is active and below its target (#201). */
function targetIsOpen(target: TargetShape): boolean {
  if (target.is_active === false || target.is_complete === true) return false;
  return (
    target.current_cents == null ||
    target.target_cents == null ||
    target.current_cents < target.target_cents
  );
}

/** A poll is open while it is active and before its `ends_at` (if any). */
function pollIsOpen(poll: PollShape): boolean {
  if (poll.is_active === false) return false;
  return poll.ends_at == null || Date.parse(poll.ends_at) > Date.now();
}

async function getJson<T>(baseUrl: string, path: string): Promise<T> {
  const res = await fetch(`${baseUrl}${path}`);
  if (!res.ok) {
    throw new Error(`Discovery GET ${path} failed: ${res.status}`);
  }
  return (await res.json()) as T;
}

/**
 * Try to fetch a resource, returning an empty array if the endpoint is
 * feature-gated (403) or missing. Used for optional discovery endpoints
 * like /api/auctions which may be disabled via feature flags.
 */
async function getJsonOptional<T extends { id: string }>(
  baseUrl: string,
  path: string,
): Promise<T[]> {
  try {
    return await getJson<T[]>(baseUrl, path);
  } catch (err) {
    const status = Number((err as Error).message.match(/failed: (\d+)/)?.[1] ?? NaN);
    // Return empty array if the endpoint is feature-gated (403) or not found (404)
    if (status === 403 || status === 404) {
      return [];
    }
    throw err;
  }
}

/** Build the synthetic-ref catalog from live discovery endpoints. */
export async function discover(baseUrl: string): Promise<Catalog> {
  const [channels, rewards, polls, targets, auctions] = await Promise.all([
    getJson<HasId[]>(baseUrl, '/api/channels'),
    getJson<RewardShape[]>(baseUrl, '/api/rewards'),
    getJson<PollShape[]>(baseUrl, '/api/polls'),
    getJson<TargetShape[]>(baseUrl, '/api/targets'),
    getJsonOptional<HasId>(baseUrl, '/api/auctions'),
  ]);

  const resolve: Record<string, string> = {};
  const channelOf: Catalog['channelOf'] = {};
  const cat: Catalog = {
    channels: [],
    rewards: [],
    polls: [],
    targets: [],
    auctions: [],
    resolve,
    channelOf,
    pledgeableRewards: [],
    rewardCostCents: {},
    rewardType: {},
    rewardCustomLabel: {},
    rewardVariants: {},
  };

  channels.forEach((c, i) => {
    const ref = `c${i + 1}`;
    cat.channels.push(ref);
    resolve[ref] = c.id;
  });
  // Real channel id -> synthetic channelRef, so an incentive tied to a
  // specific channel can be paired with that same channelRef (#58).
  const channelIdToRef = new Map(cat.channels.map((ref) => [resolve[ref], ref]));

  // Refs are numbered from the raw endpoint lists, not from what stayed open:
  // closing one incentive must not shift the refs a --replay log resolves to.
  rewards.forEach((r, i) => {
    if (!rewardIsOpen(r)) return;
    const ref = `r${i + 1}`;
    cat.rewards.push(ref);
    resolve[ref] = r.id;
    channelOf[ref] = r.channel_id ? (channelIdToRef.get(r.channel_id) ?? null) : undefined;
    cat.rewardCostCents[ref] = r.cost_cents;
    cat.rewardType[ref] = r.type;
    cat.rewardCustomLabel[ref] = r.custom_type_label ?? null;
    cat.rewardVariants[ref] = (r.variants ?? []).reduce<string[]>((open, v, j) => {
      if (v.is_active === false || Math.min(stockLeft(r), stockLeft(v)) <= 0) return open;
      const vRef = `${ref}v${j + 1}`;
      resolve[vRef] = v.id;
      open.push(vRef);
      return open;
    }, []);
    if (r.type !== 'PHYSICAL') cat.pledgeableRewards.push(ref);
  });
  polls.forEach((p, i) => {
    if (!pollIsOpen(p)) return;
    const pollRef = `p${i + 1}`;
    resolve[pollRef] = p.id;
    channelOf[pollRef] = p.channel_id ? (channelIdToRef.get(p.channel_id) ?? null) : undefined;
    const options = p.options.map((o, j) => {
      const optRef = `${pollRef}o${j + 1}`;
      resolve[optRef] = o.id;
      return optRef;
    });
    cat.polls.push({ pollRef, options });
  });
  targets.forEach((g, i) => {
    if (!targetIsOpen(g)) return;
    const ref = `g${i + 1}`;
    cat.targets.push(ref);
    resolve[ref] = g.id;
    channelOf[ref] = g.channel_id ? (channelIdToRef.get(g.channel_id) ?? null) : undefined;
  });
  auctions.forEach((a, i) => {
    const ref = `a${i + 1}`;
    cat.auctions.push(ref);
    resolve[ref] = a.id;
  });

  return cat;
}
