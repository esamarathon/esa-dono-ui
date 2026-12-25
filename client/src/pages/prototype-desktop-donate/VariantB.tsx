// PROTOTYPE — THROWAWAY (#576).
// B: a fixed workspace. No hero and no page scroll: one TOP toolbar carries Event,
// Stream, amount and Review; three full-height panes of dense, fully clickable rows
// scroll on their own, and each pane's header is that category's total.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { CATEGORY_DISPLAY } from '../../lib/categoryWords';
import { money, stockLeft, type Category, type Model } from './model';
import { AmountField, LineAmount, Meter, StreamPicker } from './parts';

const PRESETS = ['5', '10', '25', '50'];

/** Height left under the navbar and any broadcast banner. */
function useRemainingHeight() {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  useLayoutEffect(() => {
    const measure = () => setTop((ref.current?.getBoundingClientRect().top ?? 0) + window.scrollY);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    return () => observer.disconnect();
  }, []);
  return { ref, height: `max(420px, calc(100dvh - ${top}px))` };
}

function Pane({ m, category, children }: { m: Model; category: Category; children: ReactNode }) {
  const used = m.used[category];
  const over = used > m.amountCents;
  const left = m.amountCents - used;
  return (
    <section
      aria-label={CATEGORY_DISPLAY[category]}
      className="flex flex-col min-h-0 min-w-0 border-r last:border-r-0"
      style={{ borderColor: 'var(--border-strong)' }}
    >
      <div className="px-5 pt-4 pb-3 shrink-0">
        <div className="flex items-baseline justify-between gap-3 mb-2">
          <h2 className="font-display text-2xl leading-none">{CATEGORY_DISPLAY[category]}</h2>
          <span
            className="font-data text-sm tabular-nums"
            style={{ color: over ? 'var(--warn-text)' : undefined }}
          >
            {over ? `${money(-left)} over` : `${money(left)} to use`}
          </span>
        </div>
        <Meter value={used} max={m.amountCents} warn={over} />
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto pb-24" tabIndex={0}>
        {children}
      </div>
    </section>
  );
}

/** Whole row toggles; the amount field sits outside the button. */
function Row({
  on,
  disabled,
  onToggle,
  title,
  meta,
  fillPct,
  extra,
}: {
  on: boolean;
  disabled?: boolean;
  onToggle: () => void;
  title: string;
  meta: string;
  fillPct?: number;
  extra?: ReactNode;
}) {
  return (
    <div
      className="relative flex items-center"
      style={{ background: on ? 'var(--accent-tint)' : undefined }}
    >
      {fillPct !== undefined && (
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-0"
          style={{ width: `${Math.min(100, fillPct)}%`, background: 'var(--fill-faint)' }}
        />
      )}
      <button
        aria-pressed={on}
        disabled={disabled}
        className="relative flex-1 min-w-0 flex items-center gap-3 text-left px-5 py-2 font-data text-sm hover:bg-[var(--row-hover)] disabled:opacity-60"
        onClick={onToggle}
      >
        <span
          aria-hidden="true"
          className="w-5 h-5 shrink-0 rounded-sm border-2 flex items-center justify-center text-xs font-bold"
          style={{
            borderColor: on ? 'var(--accent)' : 'var(--muted)',
            background: on ? 'var(--accent)' : 'transparent',
            color: 'var(--cta-text)',
          }}
        >
          {on ? '✓' : ''}
        </span>
        <span className="flex-1 min-w-0">{title}</span>
        <span className="tabular-nums text-off-white/70 whitespace-nowrap">{meta}</span>
      </button>
      {extra && <span className="relative pr-5">{extra}</span>}
    </div>
  );
}

export function VariantB({ m }: { m: Model }) {
  const { ref, height } = useRemainingHeight();
  return (
    <div ref={ref} className="flex flex-col" style={{ height }}>
      <div
        className="sticky top-0 z-30 shrink-0 flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3 border-b"
        style={{ background: 'var(--surface-raised)', borderColor: 'var(--border-strong)' }}
      >
        <div className="min-w-0">
          <h1 className="font-display text-2xl leading-none">{m.event.name}</h1>
          <p className="font-body text-xs mt-1">
            For {m.charity}
            {m.raisedCents !== null && ` · ${money(m.raisedCents)} raised`}
          </p>
        </div>
        <StreamPicker m={m} />
        <div className="flex items-center gap-1 ml-auto">
          {PRESETS.map((value) => (
            <button
              key={value}
              aria-pressed={m.amount === value}
              className="font-data font-bold text-sm px-3 py-1.5 rounded-sm"
              style={{
                background: m.amount === value ? 'var(--accent-tint)' : 'transparent',
                boxShadow: m.amount === value ? 'inset 0 0 0 2px var(--accent)' : undefined,
              }}
              onClick={() => m.setAmount(value)}
            >
              ${value}
            </button>
          ))}
          <label className="flex items-center gap-1 font-data text-sm ml-2">
            $ <AmountField m={m} className="w-24" />
          </label>
        </div>
        {m.over ? (
          <button className="btrl-button" onClick={m.raise}>
            Raise my donation to {money(m.needed)}
          </button>
        ) : (
          // One action: with nothing picked, the same button is the skip.
          <button
            className="btrl-button"
            disabled={!m.canReview}
            onClick={m.lines.length ? m.review : m.skip}
          >
            {m.lines.length ? `Review ${money(m.amountCents)}` : 'Continue without incentives'}
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 grid grid-cols-3">
        <Pane m={m} category="poll">
          {m.polls.map((p) => (
            <div key={p.id} className="mb-4">
              <h3 className="font-data font-bold text-base leading-tight px-5 py-2">{p.title}</h3>
              {p.options.map((o) => {
                const line = m.line(o.id);
                return (
                  <Row
                    key={o.id}
                    on={!!line}
                    title={o.label}
                    meta={money(o.votes_cents)}
                    fillPct={(o.votes_cents / Math.max(1, p.total_votes_cents)) * 100}
                    onToggle={() => (line ? m.remove(o.id) : m.add('poll', o.id, o.label))}
                    extra={line && <LineAmount m={m} line={line} />}
                  />
                );
              })}
            </div>
          ))}
        </Pane>
        <Pane m={m} category="target">
          {m.targets.map((t) => {
            const line = m.line(t.id);
            return (
              <div key={t.id} className="mb-1">
                <Row
                  on={!!line}
                  title={t.title}
                  meta={`${money(t.target_cents - t.current_cents)} to go`}
                  fillPct={(t.current_cents / t.target_cents) * 100}
                  onToggle={() => (line ? m.remove(t.id) : m.add('target', t.id, t.title))}
                  extra={line && <LineAmount m={m} line={line} />}
                />
              </div>
            );
          })}
        </Pane>
        <Pane m={m} category="reward">
          {m.rewards.map((r) => {
            const left = stockLeft(r);
            const line = m.line(r.id);
            return (
              <div key={r.id} className="mb-1">
                <Row
                  on={!!line}
                  disabled={left === 0}
                  title={r.title}
                  meta={`${left === null ? '' : left === 0 ? 'None left · ' : `${left} left · `}${money(r.cost_cents)}`}
                  onToggle={() =>
                    line ? m.remove(r.id) : m.add('reward', r.id, r.title, r.cost_cents)
                  }
                />
              </div>
            );
          })}
        </Pane>
      </div>
    </div>
  );
}
