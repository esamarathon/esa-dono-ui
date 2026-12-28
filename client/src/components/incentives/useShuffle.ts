import { useLayoutEffect, useRef } from 'react';
import { prefersReducedMotion } from '../../lib/motion';

const TIMING = { duration: 700, easing: 'ease-out' };

interface Place {
  top: number;
  bars: { left: string; width: string }[];
}

/**
 * Lets the items of a list glide to their new places when their order changes;
 * an item that joins the list fades in. Items carry `data-shuffle` (their id),
 * their bars `data-shuffle-bar`: the browser drops a CSS transition on an element
 * that React moves, so a moved item's bars are animated here as well.
 */
export function useShuffle<T extends HTMLElement>() {
  const list = useRef<T | null>(null);
  const places = useRef(new Map<string, Place>());

  useLayoutEffect(() => {
    if (!list.current) return;
    const before = places.current;
    const items = [...list.current.querySelectorAll<HTMLElement>('[data-shuffle]')].map((el) => {
      const bars = [...el.querySelectorAll<HTMLElement>('[data-shuffle-bar]')];
      const place: Place = {
        // Within the list: a list that moves as a whole is no shuffle.
        top: el.offsetTop - list.current!.offsetTop,
        bars: bars.map((b) => ({ left: b.style.left || '0px', width: b.style.width })),
      };
      return { id: el.dataset.shuffle!, el, bars, place };
    });
    places.current = new Map(items.map(({ id, place }) => [id, place]));

    const ids = items.map(({ id }) => id).join();
    if (before.size === 0 || ids === [...before.keys()].join() || prefersReducedMotion()) return;
    for (const { id, el, bars, place } of items) {
      const old = before.get(id);
      if (!old) {
        el.animate?.([{ opacity: 0 }, { opacity: 1 }], TIMING);
        continue;
      }
      if (old.top !== place.top)
        el.animate?.(
          [{ transform: `translateY(${old.top - place.top}px)` }, { transform: 'none' }],
          TIMING,
        );
      bars.forEach((bar, i) => {
        if (old.bars[i]) bar.animate?.([{ ...old.bars[i] }, { ...place.bars[i]! }], TIMING);
      });
    }
  });

  return list;
}
