// PROTOTYPE — THROWAWAY (#576). In-memory donation state plus read-only catalog.
import { useEffect, useMemo, useState } from 'react';
import { isAvailableOn } from '@dono/shared';
import type { Poll, PublicEvent, Reward, Target } from '../../types';
import { setPicks, useCurrentEvent, useSite } from './site';

export type Category = 'poll' | 'target' | 'reward';
/** Column order from the #576 sketch. */
export const CATEGORIES: Category[] = ['poll', 'target', 'reward'];

export interface Line {
  /** Poll option, target or reward id: one line each. */
  id: string;
  category: Category;
  label: string;
  cents: number;
}
export interface Catalog {
  event: PublicEvent;
  /** Event has no charity field yet (#576): sample value everywhere. */
  charity: string;
  raisedCents: number | null;
  polls: Poll[];
  targets: Target[];
  rewards: Reward[];
}

export const money = (cents: number) =>
  `$${(cents / 100).toLocaleString('en-US', {
    minimumFractionDigits: cents % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;

/** Units left, or null when unlimited. */
export const stockLeft = (r: Reward) =>
  r.quantity_total === null ? null : Math.max(0, r.quantity_total - r.quantity_claimed);

/** Null while loading, or while several Events run and the donor has not chosen one. */
export function useProtoModel() {
  const { site } = useSite();
  const { current } = useCurrentEvent();
  const [amount, setAmount] = useState('25');
  const [streamId, setStreamId] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [action, setAction] = useState<string | null>(null);
  const catalog = useMemo(
    () =>
      site && current
        ? {
            event: current,
            charity: current.charity,
            raisedCents: current.raisedCents,
            polls: site.polls,
            targets: site.targets,
            rewards: site.rewards,
            sample: site.sample,
          }
        : null,
    [site, current],
  );

  // Another Event: its own Streams and incentives. The amount stays (#403).
  useEffect(() => {
    setStreamId(current?.channels[0]?.id ?? null);
    setLines([]);
  }, [current]);
  // The Event menu in the navbar warns before a switch drops these.
  useEffect(() => {
    setPicks(lines.length);
    return () => setPicks(0);
  }, [lines.length]);

  useEffect(() => {
    if (!action) return;
    const timer = setTimeout(() => setAction(null), 5000);
    return () => clearTimeout(timer);
  }, [action]);

  const onStream = useMemo(() => {
    const channel = catalog?.event.channels.find((c) => c.id === streamId);
    if (!catalog || !channel) return { polls: [], targets: [], rewards: [] };
    const here = (row: { channel_id?: string | null; event_id: string; is_active?: boolean }) =>
      row.is_active !== false &&
      isAvailableOn({ channel_id: row.channel_id ?? null, event_id: row.event_id }, channel);
    return {
      polls: catalog.polls.filter(here),
      targets: catalog.targets.filter((t) => here(t) && !t.is_complete),
      rewards: catalog.rewards.filter(here),
    };
  }, [catalog, streamId]);

  if (!catalog) return null;

  const parsed = Math.round(Number(amount) * 100);
  const validAmount = !!amount && Number.isSafeInteger(parsed) && parsed >= 100;
  const amountCents = validAmount ? parsed : 0;
  const used: Record<Category, number> = { poll: 0, target: 0, reward: 0 };
  for (const line of lines) used[line.category] += line.cents;
  const needed = Math.max(...Object.values(used));
  const over = validAmount && needed > amountCents;

  return {
    ...catalog,
    ...onStream,
    amount,
    setAmount,
    amountCents,
    validAmount,
    streamId,
    /** The real flow confirms before dropping a Stream's selections; here they just go. */
    setStream: (id: string) => {
      setStreamId(id);
      setLines([]);
    },
    lines,
    line: (id: string) => lines.find((l) => l.id === id),
    /** Adds with all the money the category still has, or $5 when it is spent. */
    add: (category: Category, id: string, label: string, cents?: number) => {
      const left = amountCents - used[category];
      setLines((prev) => [
        ...prev.filter((l) => l.id !== id),
        { id, category, label, cents: cents ?? (left >= 100 ? left : 500) },
      ]);
    },
    setCents: (id: string, cents: number) =>
      setLines((prev) => prev.map((l) => (l.id === id ? { ...l, cents } : l))),
    remove: (id: string) => setLines((prev) => prev.filter((l) => l.id !== id)),
    used,
    over,
    needed,
    raise: () => setAmount(String(needed / 100)),
    canReview: validAmount && !over && !!streamId,
    action,
    review: () =>
      setAction(
        `Prototype stub: opens Review. ${money(amountCents)}, ${lines.length} incentive${lines.length === 1 ? '' : 's'}.`,
      ),
    skip: () => setAction(`Prototype stub: opens Review. ${money(amountCents)}, no incentives.`),
  };
}
export type Model = NonNullable<ReturnType<typeof useProtoModel>>;
