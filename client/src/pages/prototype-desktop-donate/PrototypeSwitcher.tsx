// PROTOTYPE — THROWAWAY (#576).
import { useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';

export default function PrototypeSwitcher({
  variants,
  current,
  sample,
  action,
}: {
  variants: { key: string; name: string }[];
  current: string;
  sample: boolean;
  action: string | null;
}) {
  const [params, setParams] = useSearchParams();
  // Review's pay button sits where the pill would be on desktop.
  const corner = params.get('step') === 'review' ? 'lg:left-4 lg:bottom-4 lg:translate-x-0' : '';
  const index = variants.findIndex((v) => v.key === current);
  const go = useCallback(
    (delta: number) => {
      const next = variants[(index + delta + variants.length) % variants.length]!;
      setParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          params.set('variant', next.key);
          return params;
        },
        { replace: true },
      );
    },
    [index, variants, setParams],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest?.('input, textarea, select, [contenteditable]')) return;
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === 'ArrowRight') go(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  if (!import.meta.env.DEV) return null;
  return (
    // Sits above a variant's bottom bar: the action must never be covered (#576).
    <div
      className={`fixed bottom-24 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-2 pointer-events-none ${corner}`}
    >
      {action && (
        <p
          role="status"
          className="pointer-events-auto max-w-xl px-4 py-2 rounded-sm font-mono text-xs"
          style={{ background: 'var(--inverse-bg)', color: 'var(--inverse-text)' }}
        >
          {action}
        </p>
      )}
      <div
        className="pointer-events-auto flex items-center gap-1 px-2 py-1 rounded-full font-mono text-xs max-w-[calc(100vw-2rem)]"
        style={{
          background: 'var(--inverse-bg)',
          color: 'var(--inverse-text)',
          boxShadow: 'var(--shadow)',
        }}
      >
        <button className="px-3 py-1" aria-label="Previous variant" onClick={() => go(-1)}>
          ←
        </button>
        <span className="truncate">
          {current}
          <span className="max-sm:hidden"> · {variants[index]!.name}</span>
          {sample && ' · sample data'}
        </span>
        <button className="px-3 py-1" aria-label="Next variant" onClick={() => go(1)}>
          →
        </button>
      </div>
    </div>
  );
}
