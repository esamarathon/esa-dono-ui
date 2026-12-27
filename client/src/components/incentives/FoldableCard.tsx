import type { ReactNode } from 'react';
import type { PoolCategory } from '@dono/shared';
import { ChevronDownIcon } from '../icons';
import { useDraftPledge } from '../../context/DraftPledgeContext';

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
 * always-open. The open cards live on the provider, so the review and back
 * keeps them (#576 decision 11).
 */
// The fold hook shares this module with its card pieces; it renders nothing.
// eslint-disable-next-line react-refresh/only-export-components
export function useCardFold<T extends { id: string }>(
  category: PoolCategory,
  items: readonly T[],
  /** The card a share link names: open from the start, beside the first one. */
  linkedId?: string | null,
): (id: string) => Fold | undefined {
  const { openCards, setOpenCards } = useDraftPledge();
  return (id: string) => {
    if (items.length <= 5) return undefined;
    // Unset until the donor folds or unfolds a card; [] is every card closed.
    const initial = [items[0]!.id, ...(linkedId ? [linkedId] : [])];
    const open = (openCards[category] ?? initial).includes(id);
    return {
      open,
      toggle: () =>
        setOpenCards((prev) => {
          const ids = prev[category] ?? initial;
          return { ...prev, [category]: open ? ids.filter((x) => x !== id) : [...ids, id] };
        }),
    };
  };
}

/** What a foldable card adds to `Card`: the corner its chevron is placed in, and
 *  the lower closed card. */
// eslint-disable-next-line react-refresh/only-export-components
export function foldCardClass(fold?: Fold): string {
  return fold ? `relative ${fold.open ? '' : 'py-3'}` : '';
}

/** The title row's `className`: it ends left of the chevron. */
// eslint-disable-next-line react-refresh/only-export-components
export function foldRowClass(fold?: Fold): string {
  return fold ? 'pr-[31px]' : '';
}

/**
 * A card's title: plain in short categories, the fold toggle in folded ones
 * (with a summary line, and a thumbnail if the category has pictures, while
 * folded). The chevron keeps to the card's top right corner, whatever stands
 * beside the title: the pointer that opened a card can close it again.
 */
export function CardTitle({
  title,
  meta,
  picked,
  fold,
  thumbnail,
}: {
  title: string;
  /** One-line summary shown while the card is folded. */
  meta?: ReactNode;
  picked?: boolean;
  fold?: Fold;
  /** Left of the title while the card is folded. */
  thumbnail?: ReactNode;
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
        // Every button lifts on hover, which would move the chevron: an element
        // with a transform becomes the box its absolute children are placed in.
        className="w-full flex items-center gap-3 text-left font-data hover:!transform-none"
      >
        {!fold.open && thumbnail}
        <span className="flex-1 min-w-0">
          <span className="block font-bold text-lg leading-tight text-off-white">
            {pickedMark}
            {title}
          </span>
          {!fold.open && meta && (
            <span className="block text-sm tabular-nums text-off-white/70">{meta}</span>
          )}
        </span>
        {/* 44px to press around a 20px icon: 16px from the card's right edge,
            its centre 26px from the top. */}
        <span
          aria-hidden="true"
          data-testid="fold-chevron"
          className="absolute top-[3px] right-[3px] w-11 h-11 flex items-center justify-center"
          style={{ color: 'var(--link)' }}
        >
          <ChevronDownIcon
            strokeWidth={2.5}
            className={`w-5 h-5 transition-transform ${fold.open ? 'rotate-180' : ''}`}
          />
        </span>
      </button>
    </h3>
  );
}
