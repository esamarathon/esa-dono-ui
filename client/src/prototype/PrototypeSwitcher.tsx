import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * PROTOTYPE furniture — floating variant switcher, never shipped.
 * Left/right arrows (click or keyboard) move between variants and keep the
 * choice in `?variant=` so a reload or a shared link lands on the same one.
 */
export default function PrototypeSwitcher({
  variants,
}: {
  variants: { key: string; name: string }[];
}) {
  const [params, setParams] = useSearchParams();
  const current = variants.find((v) => v.key === (params.get('variant') ?? 'A')) ?? variants[0]!;

  const go = (step: number) => {
    const next = variants[(variants.indexOf(current) + step + variants.length) % variants.length]!;
    const nextParams = new URLSearchParams(params);
    nextParams.set('variant', next.key);
    setParams(nextParams, { replace: true });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable))
        return;
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === 'ArrowRight') go(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // A stray merge must never ship the bar to users.
  if (import.meta.env.PROD) return null;

  return (
    <div className="fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/50 bg-black px-2 py-1.5 font-data text-sm text-white shadow-2xl">
      <button
        aria-label="Previous variant"
        onClick={() => go(-1)}
        className="rounded-full px-3 py-1 text-lg leading-none hover:bg-white/10"
      >
        ←
      </button>
      <span className="whitespace-nowrap px-1">
        <b>{current.key}</b> — {current.name}
      </span>
      <button
        aria-label="Next variant"
        onClick={() => go(1)}
        className="rounded-full px-3 py-1 text-lg leading-none hover:bg-white/10"
      >
        →
      </button>
    </div>
  );
}
