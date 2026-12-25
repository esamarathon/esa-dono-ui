// PROTOTYPE — THROWAWAY (#576).
// A: the sketch as drawn. Centred header and large amounts, three equal columns of
// full cards, the whole page scrolls, and the totals live in a bar at the BOTTOM.
import ProgressBar from '../../components/ProgressBar';
import { CATEGORY_DISPLAY } from '../../lib/categoryWords';
import { CATEGORIES, money, stockLeft, type Model } from './model';
import { AmountField, LineAmount, Meter, StreamPicker } from './parts';

const PRESETS = ['10', '20', '40'];

export function VariantA({ m }: { m: Model }) {
  const other = !PRESETS.includes(m.amount);
  return (
    <div>
      <div className="max-w-[1440px] mx-auto px-8 pt-8 pb-12">
        <header className="text-center">
          <h1 className="font-display text-6xl leading-none">{m.event.name}</h1>
          <p className="font-body text-lg mt-2">
            Raising money for <strong>{m.charity}</strong>
            {m.raisedCents !== null && (
              <>
                {' · '}
                <span className="text-d-yellow tabular-nums">{money(m.raisedCents)}</span> so far
              </>
            )}
          </p>
          <div className="flex justify-center items-stretch gap-3 mt-6">
            {PRESETS.map((value) => (
              <button
                key={value}
                aria-pressed={m.amount === value}
                className="w-28 py-3 rounded-md font-display text-3xl"
                style={{
                  background: m.amount === value ? 'var(--accent)' : 'var(--fill-faint)',
                  color: m.amount === value ? 'var(--cta-text)' : undefined,
                }}
                onClick={() => m.setAmount(value)}
              >
                ${value}
              </button>
            ))}
            <label
              className="flex items-center gap-2 px-4 rounded-md font-data text-lg"
              style={{
                background: 'var(--fill-faint)',
                boxShadow: other ? 'inset 0 0 0 2px var(--accent)' : undefined,
              }}
            >
              Other $
              <AmountField m={m} className="w-24" />
            </label>
          </div>
          <p className="font-body text-base mt-5">
            Your {m.validAmount ? money(m.amountCents) : 'donation'} counts in full toward polls,
            and targets, and rewards.
          </p>
          <button
            className="btrl-button btrl-button-outline mt-3"
            disabled={!m.validAmount}
            onClick={m.skip}
          >
            Skip incentives
          </button>
        </header>

        <div className="flex items-center gap-3 mt-10 mb-4">
          <span className="font-data text-sm">Showing incentives for</span>
          <StreamPicker m={m} />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <section aria-label="Polls" className="flex flex-col gap-4">
            <h2 className="font-display text-3xl">Polls</h2>
            {m.polls.map((p) => {
              const lead = Math.max(1, ...p.options.map((o) => o.votes_cents));
              return (
                <article key={p.id} className="btrl-panel p-4">
                  <h3 className="font-data font-bold text-lg leading-tight">{p.title}</h3>
                  {p.description && (
                    <p className="font-body text-sm text-off-white/70 mt-1">{p.description}</p>
                  )}
                  <div className="flex flex-col gap-3 mt-3">
                    {p.options.map((o) => {
                      const line = m.line(o.id);
                      return (
                        <div key={o.id}>
                          <div className="flex items-center justify-between gap-3 mb-1">
                            <span className="font-data text-sm">
                              {o.label}{' '}
                              <span className="text-off-white/70 tabular-nums">
                                {money(o.votes_cents)}
                              </span>
                            </span>
                            {line ? (
                              <span className="flex items-center gap-2 shrink-0">
                                <LineAmount m={m} line={line} />
                                <button
                                  className="font-data text-sm underline"
                                  onClick={() => m.remove(o.id)}
                                >
                                  Remove
                                </button>
                              </span>
                            ) : (
                              <button
                                className="font-data font-bold text-sm shrink-0"
                                style={{ color: 'var(--link)' }}
                                aria-label={`Vote for ${o.label}`}
                                onClick={() => m.add('poll', o.id, o.label)}
                              >
                                Vote
                              </button>
                            )}
                          </div>
                          <ProgressBar value={o.votes_cents} max={lead} shadowedTrack />
                        </div>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </section>

          <section aria-label="Targets" className="flex flex-col gap-4">
            <h2 className="font-display text-3xl">Targets</h2>
            {m.targets.map((t) => {
              const line = m.line(t.id);
              return (
                <article key={t.id} className="btrl-panel p-4">
                  <h3 className="font-data font-bold text-lg leading-tight">{t.title}</h3>
                  {t.description && (
                    <p className="font-body text-sm text-off-white/70 mt-1">{t.description}</p>
                  )}
                  <div className="mt-3">
                    <ProgressBar
                      value={t.current_cents}
                      max={t.target_cents}
                      previewPct={
                        line ? ((t.current_cents + line.cents) / t.target_cents) * 100 : undefined
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3 mt-2">
                    <span className="font-data text-sm tabular-nums">
                      {money(t.current_cents)} of {money(t.target_cents)}
                    </span>
                    {line ? (
                      <span className="flex items-center gap-2">
                        <LineAmount m={m} line={line} />
                        <button
                          className="font-data text-sm underline"
                          onClick={() => m.remove(t.id)}
                        >
                          Remove
                        </button>
                      </span>
                    ) : (
                      <button
                        className="btrl-button btrl-button-outline"
                        onClick={() => m.add('target', t.id, t.title)}
                      >
                        Add
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </section>

          <section aria-label="Rewards" className="flex flex-col gap-4">
            <h2 className="font-display text-3xl">Rewards</h2>
            {m.rewards.map((r) => {
              const left = stockLeft(r);
              const line = m.line(r.id);
              return (
                <article key={r.id} className="btrl-panel p-4">
                  {r.image_url && (
                    <img
                      src={r.image_url}
                      alt=""
                      className="w-full h-40 object-cover rounded-sm mb-3"
                    />
                  )}
                  <div className="flex justify-between gap-3">
                    <h3 className="font-data font-bold text-lg leading-tight">{r.title}</h3>
                    <span className="font-display text-2xl leading-none text-d-yellow">
                      {money(r.cost_cents)}
                    </span>
                  </div>
                  {r.description && (
                    <p className="font-body text-sm text-off-white/70 mt-1">{r.description}</p>
                  )}
                  <div className="flex items-center justify-between mt-3">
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
                      {line ? 'Remove' : 'Add'}
                    </button>
                  </div>
                </article>
              );
            })}
          </section>
        </div>
      </div>

      <div
        className="sticky bottom-0 z-30 border-t"
        style={{ background: 'var(--bg)', borderColor: 'var(--border-strong)' }}
      >
        <div className="max-w-[1440px] mx-auto px-8 py-3 flex items-center gap-8">
          {CATEGORIES.map((c) => (
            <div key={c} className="flex-1 min-w-0 font-data text-sm">
              <span className="flex justify-between gap-2 mb-1">
                <span className="font-bold">{CATEGORY_DISPLAY[c]}</span>
                <span
                  className="tabular-nums whitespace-nowrap"
                  style={{ color: m.used[c] > m.amountCents ? 'var(--warn-text)' : undefined }}
                >
                  {money(m.used[c])} of {money(m.amountCents)}
                </span>
              </span>
              <Meter value={m.used[c]} max={m.amountCents} warn={m.used[c] > m.amountCents} />
            </div>
          ))}
          {m.over ? (
            <button className="btrl-button shrink-0" onClick={m.raise}>
              Raise my donation to {money(m.needed)}
            </button>
          ) : (
            <button className="btrl-button shrink-0" disabled={!m.canReview} onClick={m.review}>
              Review {money(m.amountCents)} donation
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
