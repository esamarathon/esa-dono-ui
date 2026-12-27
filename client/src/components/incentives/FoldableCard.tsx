import { useState, type ReactNode } from 'react';

/** One card's folded state (#576 decision 5). */
export interface Fold {
  open: boolean;
  toggle: () => void;
}

/**
 * Folding for one category's cards (#576 decision 5): a category with more
 * than 5 items folds its cards, with the first one open. Clicking a folded
 * card opens it and never closes the others, so the card just clicked never
 * jumps (the prototype's `long` mode). Short categories render their cards as
 * always-open.
 */
// The fold hook shares this module with its card pieces; it renders nothing.
// eslint-disable-next-line react-refresh/only-export-components
export function useCardFold<T extends { id: string }>(
  items: readonly T[],
  /** The card a share link names: open from the start, beside the first one. */
  linkedId?: string | null,
): (id: string) => Fold | undefined {
  const [openIds, setOpenIds] = useState<string[] | null>(null);
  return (id: string) => {
    if (items.length <= 5) return undefined;
    // null until the donor folds or unfolds a card; [] is every card closed.
    const initial = [items[0]!.id, ...(linkedId ? [linkedId] : [])];
    const open = (openIds ?? initial).includes(id);
    return {
      open,
      toggle: () =>
        setOpenIds((prev) => {
          const ids = prev ?? initial;
          return open ? ids.filter((x) => x !== id) : [...ids, id];
        }),
    };
  };
}

/**
 * A card's title row: plain in short categories, the fold toggle in folded
 * ones (with a summary line while folded).
 */
export function CardTitle({
  title,
  meta,
  picked,
  fold,
  extra,
}: {
  title: string;
  /** One-line summary shown while the card is folded. */
  meta?: ReactNode;
  picked?: boolean;
  fold?: Fold;
  /** Beside the title (e.g. a share link); hidden while folded. */
  extra?: ReactNode;
}) {
  const pickedMark = picked ? <span className="text-d-yellow">✓ </span> : null;
  // A short category renders its cards as they always did (#576 decision 5).
  if (!fold) return <h3 className="font-data font-bold text-lg text-off-white">{title}</h3>;
  return (
    <h3 className="min-w-0 flex-1">
      <button
        type="button"
        aria-expanded={fold.open}
        onClick={fold.toggle}
        className="w-full min-h-[44px] flex items-center gap-3 text-left font-data"
      >
        <span className="flex-1 min-w-0">
          <span className="block font-bold text-lg leading-tight text-off-white">
            {pickedMark}
            {title}
          </span>
          {!fold.open && meta && (
            <span className="block text-sm tabular-nums text-off-white/70">{meta}</span>
          )}
        </span>
        <span aria-hidden="true" className="text-xl leading-none" style={{ color: 'var(--link)' }}>
          {fold.open ? '−' : '+'}
        </span>
      </button>
      {fold.open && extra}
    </h3>
  );
}
