// PROTOTYPE — THROWAWAY (#576). Turns the in-memory donation into review rows, with the
// app's own plan and target cap, plus the automatic rows and removals proposed in #516.
import { planPledge, previewTargetCap, type PledgePlan } from '@dono/shared';
import type { Category, Model } from './model';

export interface ReviewRow {
  key: string;
  category: Category;
  label: string;
  /** What the donor chose; 0 on an automatic row. */
  pickCents: number;
  /** The rest of the donation, added on top of the pick or as an automatic row. */
  restCents: number;
  /** Removed at review (#516): the rest no longer counts, but can be undone. */
  removed: boolean;
  /** Not picked by the donor at all. */
  auto: boolean;
  /** A target that needs less than the donation gives it. */
  needsCents?: number;
  otherCents?: number;
}

/** #516: the open poll that ends first, its option with the fewest votes, up to a tie. */
function autoPoll(m: Model) {
  const poll = m.polls
    .filter((p) => p.ends_at)
    .sort((a, b) => Date.parse(a.ends_at!) - Date.parse(b.ends_at!))[0];
  if (!poll?.options.length) return null;
  const least = poll.options.reduce((a, b) => (b.votes_cents < a.votes_cents ? b : a));
  const lead = Math.max(...poll.options.map((o) => o.votes_cents));
  const cents = Math.min(m.amountCents, lead - least.votes_cents);
  return cents > 0 ? { id: least.id, label: least.label, cents } : null;
}

export function reviewOf(
  m: Model,
  removed: string[],
  { auto, walletCents }: { auto: boolean; walletCents: number },
): { plan: PledgePlan; rows: ReviewRow[] } | null {
  if (!m.validAmount) return null;
  const plan = planPledge({
    pledge_amount_cents: m.amountCents,
    available_wallet_cents: walletCents,
    selections: m.lines.map((l, i) => ({
      kind: l.category === 'reward' ? 'REWARD' : l.category === 'target' ? 'TARGET' : 'POLL_VOTE',
      target_id: l.id,
      amount_cents: l.cents,
      insertion_order: i,
      unit_price_cents: l.category === 'reward' ? l.cents : null,
      reward_type: m.rewards.find((r) => r.id === l.id)?.type ?? null,
    })),
  });
  const left = (id: string) => {
    const t = m.targets.find((x) => x.id === id);
    return t ? Math.max(0, t.target_cents - t.current_cents) : 0;
  };
  const kept = plan.top_up_rows.filter((r) => !removed.includes(m.lines[r.selection_index]!.id));
  const cap = previewTargetCap(
    { ...plan, top_up_rows: kept },
    Object.fromEntries(m.targets.map((t) => [t.id, left(t.id)])),
  );
  const rows = m.lines.map((l, i): ReviewRow => {
    const capRow = l.category === 'target' ? cap.rows.find((r) => r.target_id === l.id) : null;
    const planned = plan.top_up_rows.find((r) => r.selection_index === i)?.amount_cents ?? 0;
    const isRemoved = removed.includes(l.id) && planned > 0;
    const row = { key: l.id, category: l.category, label: l.label, auto: false };
    if (capRow?.capped) {
      const placed = capRow.donor_cents + capRow.auto_cents;
      return {
        ...row,
        pickCents: placed,
        restCents: 0,
        removed: false,
        needsCents: left(l.id),
        otherCents: capRow.intended_cents - placed,
      };
    }
    return {
      ...row,
      pickCents: capRow?.donor_cents ?? l.cents,
      // Another target's overflow can land here, so ask the cap for what is really added.
      restCents: isRemoved ? planned : (capRow?.auto_cents ?? planned),
      removed: isRemoved,
    };
  });
  if (auto) {
    const poll = m.used.poll === 0 ? autoPoll(m) : null;
    if (poll)
      rows.push({
        key: 'auto-poll',
        category: 'poll',
        label: poll.label,
        pickCents: 0,
        restCents: poll.cents,
        removed: removed.includes('auto-poll'),
        auto: true,
      });
    const target = m.used.target === 0 ? m.targets[0] : undefined;
    if (target) {
      const cents = Math.min(m.amountCents, left(target.id));
      rows.push({
        key: 'auto-target',
        category: 'target',
        label: target.title,
        pickCents: 0,
        restCents: cents,
        removed: removed.includes('auto-target'),
        auto: true,
        ...(cents < m.amountCents
          ? { needsCents: cents, otherCents: m.amountCents - cents }
          : undefined),
      });
    }
  }
  return { plan, rows };
}
