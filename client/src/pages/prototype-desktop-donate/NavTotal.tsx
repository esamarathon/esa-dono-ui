// PROTOTYPE — THROWAWAY (#576). Rule (2026-12-25): the total raised is shown boldly on every
// donor page. It always names its Event. With several Events running and none chosen, every
// Event keeps its own total; they are never added up.
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { money } from './model';
import { chooseEvent, useCurrentEvent, useSite, type SiteEvent } from './site';

const amountText = (e: SiteEvent) => (e.raisedCents === null ? '–' : money(e.raisedCents));

export default function NavTotal() {
  const { site, picks } = useSite();
  const { current, pinned } = useCurrentEvent();
  const [open, setOpen] = useState(false);
  const [params, setParams] = useSearchParams();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', outside);
    window.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', outside);
      window.removeEventListener('keydown', escape);
    };
  }, [open]);

  const events = site?.events ?? [];
  const choose = (id: string) => {
    chooseEvent(id);
    setOpen(false);
    // Another Event has nothing to review yet.
    if (id !== current?.id && params.has('step')) {
      const next = new URLSearchParams(params);
      next.delete('step');
      setParams(next, { replace: true });
    }
  };
  const chevron = (
    <span aria-hidden="true" className="text-sm shrink-0" style={{ color: 'var(--link)' }}>
      ▾
    </span>
  );
  const figure = current && (
    <>
      <strong className="font-display text-3xl lg:text-4xl leading-none text-d-yellow tabular-nums">
        {amountText(current)}
      </strong>
      <span className="min-w-0 font-body text-sm leading-tight text-left">
        <span className="block">raised at</span>
        <span className="block font-bold truncate">{current.name}</span>
      </span>
    </>
  );

  return (
    // Phones: a row of its own, the part of the navbar that stays while scrolling.
    <div
      ref={box}
      data-testid="nav-total"
      className="relative flex items-center justify-center gap-4 max-lg:order-last max-lg:basis-full max-lg:h-[52px] min-w-0 lg:ml-auto lg:-my-0.5"
    >
      {current ? (
        events.length > 1 && !pinned ? (
          <button
            className="flex items-center gap-2.5 min-w-0 min-h-[44px]"
            aria-expanded={open}
            aria-label={`${amountText(current)} raised at ${current.name}. Change event`}
            onClick={() => setOpen((v) => !v)}
          >
            {figure}
            {chevron}
          </button>
        ) : (
          <p className="flex items-center gap-2.5 min-w-0">{figure}</p>
        )
      ) : (
        <>
          {events.slice(0, 2).map((e) => (
            <button
              key={e.id}
              className="min-w-0 max-lg:flex-1 min-h-[44px] text-left leading-tight lg:flex lg:items-center lg:gap-2"
              aria-label={`${amountText(e)} raised at ${e.name}. Choose this event`}
              onClick={() => choose(e.id)}
            >
              <strong className="block font-display text-2xl lg:text-3xl leading-none text-d-yellow tabular-nums">
                {amountText(e)}
              </strong>
              <span className="block font-body text-sm truncate">{e.name}</span>
            </button>
          ))}
          {events.length > 2 && (
            <button
              className="shrink-0 min-h-[44px] flex items-center gap-1 font-data font-bold text-sm"
              aria-expanded={open}
              aria-label={`All ${events.length} events`}
              onClick={() => setOpen((v) => !v)}
            >
              +{events.length - 2} {chevron}
            </button>
          )}
        </>
      )}
      {open && (
        <div
          className="absolute top-full right-0 max-lg:left-0 lg:w-[360px] lg:mt-2 p-2 btrl-panel z-50"
          style={{ background: 'var(--surface-raised)' }}
        >
          <p className="px-2 py-1 font-body text-sm">
            {picks > 0
              ? `Changing the event removes the ${picks === 1 ? 'incentive' : `${picks} incentives`} you picked. Your amount stays.`
              : 'Choose the event you want to follow and donate to.'}
          </p>
          {events.map((e) => {
            const on = e.id === current?.id;
            return (
              <button
                key={e.id}
                aria-pressed={on}
                className="w-full min-h-[48px] px-2 flex items-center justify-between gap-3 rounded-sm text-left"
                style={{ background: on ? 'var(--border)' : undefined }}
                onClick={() => choose(e.id)}
              >
                <span className="min-w-0 truncate font-data font-bold text-sm">
                  {on && '✓ '}
                  {e.name}
                </span>
                <strong className="font-display text-2xl leading-none text-d-yellow tabular-nums">
                  {amountText(e)}
                </strong>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
