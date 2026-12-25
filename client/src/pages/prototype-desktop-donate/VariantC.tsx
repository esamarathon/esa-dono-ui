// PROTOTYPE — THROWAWAY (#576).
// C: focus column. The header is split (Event left, amount right). All three
// columns stay on screen, but one is wide with full detail while the other two are
// summaries that open on click. The bar reads as a sentence of what was picked.
import { useState, type ReactNode } from 'react';
import ProgressBar from '../../components/ProgressBar';
import { useTheme } from '../../context/ThemeContext';
import { CATEGORY_DISPLAY } from '../../lib/categoryWords';
import { emblemSrcFor } from '../../lib/theme';
import { CATEGORIES, money, stockLeft, type Category, type Model } from './model';
import { AmountField, LineAmount, Meter, StreamPicker } from './parts';

const PRESETS = ['5', '10', '25', '50'];

function Summary({
  title,
  meta,
  picked,
  stacked,
}: {
  title: string;
  meta: string;
  picked: boolean;
  stacked?: boolean;
}) {
  return (
    <span
      className={`flex py-2 font-data text-sm ${stacked ? 'flex-col' : 'justify-between gap-3'}`}
    >
      <span className={picked ? 'font-bold' : ''}>
        {picked && '✓ '}
        {title}
      </span>
      <span className={`tabular-nums text-off-white/70 ${stacked ? '' : 'whitespace-nowrap'}`}>
        {meta}
      </span>
    </span>
  );
}

function Choice({
  m,
  id,
  category,
  label,
  children,
}: {
  m: Model;
  id: string;
  category: Category;
  label: string;
  children: ReactNode;
}) {
  const line = m.line(id);
  return (
    <div className="grid grid-cols-[1fr_11rem] gap-5 items-center py-2">
      <div className="min-w-0">{children}</div>
      {line ? (
        <span className="flex items-center justify-end gap-3">
          <LineAmount m={m} line={line} />
          <button
            className="font-data text-sm underline"
            aria-label={`Remove ${label}`}
            onClick={() => m.remove(id)}
          >
            Remove
          </button>
        </span>
      ) : (
        <button
          className="btrl-button btrl-button-outline justify-self-end"
          aria-label={`Put money on ${label}`}
          onClick={() => m.add(category, id, label)}
        >
          Add {money(Math.max(m.amountCents - m.used[category], 0) || 500)}
        </button>
      )}
    </div>
  );
}

export function VariantC({ m }: { m: Model }) {
  const { resolved, season } = useTheme();
  const [focus, setFocus] = useState<Category>('poll');

  const detail: Record<Category, ReactNode> = {
    poll: m.polls.map((p) => (
      <article key={p.id} className="mb-8">
        <h3 className="font-data font-bold text-xl leading-tight">{p.title}</h3>
        {p.description && <p className="font-body text-sm text-off-white/70">{p.description}</p>}
        <div className="mt-2">
          {p.options.map((o) => (
            <Choice key={o.id} m={m} id={o.id} category="poll" label={o.label}>
              <ProgressBar
                shadowedTrack
                value={o.votes_cents}
                max={Math.max(1, ...p.options.map((x) => x.votes_cents))}
                label={
                  <>
                    <span className="text-off-white">{o.label}</span>
                    <span className="tabular-nums">{money(o.votes_cents)}</span>
                  </>
                }
              />
            </Choice>
          ))}
        </div>
      </article>
    )),
    target: m.targets.map((t) => {
      const line = m.line(t.id);
      return (
        <article key={t.id} className="mb-6">
          <h3 className="font-data font-bold text-xl leading-tight">{t.title}</h3>
          {t.description && <p className="font-body text-sm text-off-white/70">{t.description}</p>}
          <Choice m={m} id={t.id} category="target" label={t.title}>
            <ProgressBar
              value={t.current_cents}
              max={t.target_cents}
              previewPct={
                line ? ((t.current_cents + line.cents) / t.target_cents) * 100 : undefined
              }
              label={
                <>
                  <span className="tabular-nums">{money(t.current_cents)}</span>
                  <span className="tabular-nums">{money(t.target_cents)}</span>
                </>
              }
            />
          </Choice>
        </article>
      );
    }),
    reward: (
      <div className="grid grid-cols-2 gap-4">
        {m.rewards.map((r) => {
          const left = stockLeft(r);
          const line = m.line(r.id);
          return (
            <article
              key={r.id}
              className="p-4 rounded-md flex flex-col"
              style={{ background: 'var(--fill-faint)' }}
            >
              {r.image_url && (
                <img
                  src={r.image_url}
                  alt=""
                  className="w-full h-32 object-cover rounded-sm mb-3"
                />
              )}
              <h3 className="font-data font-bold text-lg leading-tight">{r.title}</h3>
              <p className="font-body text-sm text-off-white/70 mt-1 mb-3">{r.description}</p>
              <div className="mt-auto flex items-center justify-between gap-2">
                <span className="font-data text-sm">
                  {left === null ? '' : left === 0 ? 'None left' : `${left} left`}
                </span>
                <button
                  className="btrl-button btrl-button-outline"
                  disabled={left === 0}
                  onClick={() =>
                    line ? m.remove(r.id) : m.add('reward', r.id, r.title, r.cost_cents)
                  }
                >
                  {line ? 'Remove' : `Add ${money(r.cost_cents)}`}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    ),
  };
  const summary: Record<Category, ReactNode> = {
    poll: m.polls.map((p) => {
      const lead = [...p.options].sort((a, b) => b.votes_cents - a.votes_cents)[0];
      return (
        <Summary
          key={p.id}
          title={p.title}
          stacked
          meta={lead ? `${lead.label} leads` : ''}
          picked={p.options.some((o) => m.line(o.id))}
        />
      );
    }),
    target: m.targets.map((t) => (
      <Summary
        key={t.id}
        title={t.title}
        meta={`${Math.floor((t.current_cents / t.target_cents) * 100)}%`}
        picked={!!m.line(t.id)}
      />
    )),
    reward: m.rewards.map((r) => (
      <Summary
        key={r.id}
        title={r.title}
        meta={stockLeft(r) === 0 ? 'None left' : money(r.cost_cents)}
        picked={!!m.line(r.id)}
      />
    )),
  };

  return (
    <div className="max-w-[1600px] mx-auto px-8 pb-32">
      <header className="flex items-center justify-between gap-10 py-6">
        <div className="flex items-center gap-5 min-w-0">
          <img src={emblemSrcFor(resolved, season)} alt="" className="w-28 h-28 shrink-0" />
          <div className="min-w-0">
            <h1 className="font-display text-5xl leading-none">{m.event.name}</h1>
            <p className="font-body text-base mt-2">
              Raising money for <strong>{m.charity}</strong>
              {m.raisedCents !== null && (
                <>
                  {' · '}
                  <span className="text-d-yellow tabular-nums">{money(m.raisedCents)}</span> so far
                </>
              )}
            </p>
            <StreamPicker m={m} className="mt-3" />
          </div>
        </div>
        <div className="shrink-0">
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2 font-display text-5xl">
              $ <AmountField m={m} className="w-40 text-5xl" />
            </label>
            <div className="grid grid-cols-2 gap-1">
              {PRESETS.map((value) => (
                <button
                  key={value}
                  aria-pressed={m.amount === value}
                  className="font-data font-bold text-sm px-4 py-1.5 rounded-sm"
                  style={{
                    background: m.amount === value ? 'var(--accent)' : 'var(--fill-faint)',
                    color: m.amount === value ? 'var(--cta-text)' : undefined,
                  }}
                  onClick={() => m.setAmount(value)}
                >
                  ${value}
                </button>
              ))}
            </div>
          </div>
          <p className="font-body text-sm mt-2 max-w-sm">
            The full amount counts toward polls, and targets, and rewards.
          </p>
        </div>
      </header>

      {/* Sticks to both edges, so the action is on screen at any scroll position (#578). */}
      <div
        className="sticky top-0 bottom-0 z-30 flex items-center gap-2 px-4 py-2 mb-6 rounded-md border"
        style={{ background: 'var(--surface-raised)', borderColor: 'var(--border-strong)' }}
      >
        {CATEGORIES.map((c) => {
          const picked = m.lines.filter((l) => l.category === c);
          const over = m.used[c] > m.amountCents;
          return (
            <button
              key={c}
              className="flex-1 min-w-0 text-left px-3 py-1 rounded-sm font-data text-sm hover:bg-[var(--row-hover)]"
              onClick={() => {
                setFocus(c);
                window.scrollTo({ top: 0 });
              }}
            >
              <span className="block truncate">
                <strong>{CATEGORY_DISPLAY[c]}:</strong>{' '}
                {picked.length === 0
                  ? 'nothing picked'
                  : picked.length === 1
                    ? picked[0]!.label
                    : `${picked.length} picked`}
              </span>
              <span
                className="block tabular-nums"
                style={{ color: over ? 'var(--warn-text)' : undefined }}
              >
                {money(m.used[c])} of {money(m.amountCents)}
                {over && ', over your donation'}
              </span>
            </button>
          );
        })}
        {m.over ? (
          <button className="btrl-button shrink-0" onClick={m.raise}>
            Raise my donation to {money(m.needed)}
          </button>
        ) : (
          <>
            {m.lines.length === 0 && (
              <button
                className="btrl-button btrl-button-outline shrink-0"
                disabled={!m.canReview}
                onClick={m.skip}
              >
                Skip incentives
              </button>
            )}
            <button className="btrl-button shrink-0" disabled={!m.canReview} onClick={m.review}>
              Review {money(m.amountCents)}
            </button>
          </>
        )}
      </div>

      <div
        className="grid gap-6 items-start motion-safe:transition-[grid-template-columns] motion-safe:duration-300"
        style={{
          gridTemplateColumns: CATEGORIES.map((c) =>
            c === focus ? 'minmax(0, 2.4fr)' : 'minmax(0, 1fr)',
          ).join(' '),
        }}
      >
        {CATEGORIES.map((c) =>
          c === focus ? (
            <section key={c} aria-label={CATEGORY_DISPLAY[c]} className="btrl-panel p-6">
              <h2 className="font-display text-3xl leading-none mb-5">{CATEGORY_DISPLAY[c]}</h2>
              {detail[c]}
            </section>
          ) : (
            <button
              key={c}
              aria-label={`Open ${CATEGORY_DISPLAY[c]}`}
              className="text-left p-6 rounded-md border hover:bg-[var(--row-hover)]"
              style={{ borderColor: 'var(--border-strong)' }}
              onClick={() => setFocus(c)}
            >
              <span className="flex items-baseline justify-between mb-3">
                <span className="font-display text-3xl leading-none uppercase">
                  {CATEGORY_DISPLAY[c]}
                </span>
                <span className="font-data text-sm" style={{ color: 'var(--link)' }}>
                  Open
                </span>
              </span>
              <Meter value={m.used[c]} max={m.amountCents} warn={m.used[c] > m.amountCents} />
              <span className="block mt-3">{summary[c]}</span>
            </button>
          ),
        )}
      </div>
    </div>
  );
}
