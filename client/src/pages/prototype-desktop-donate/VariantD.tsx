// PROTOTYPE — THROWAWAY (#576).
// D and its variations D2-D4. D: the Penpot "Future UI (#576)" design, with C's split header and C's bar that
// names what was picked. The only variant built for phones: below `lg` the header
// stacks, the three columns become tabs, and the bar keeps the amount and Review.
import { useEffect, useState } from 'react';
import InfoTip from '../../components/InfoTip';
import { useTheme } from '../../context/ThemeContext';
import { CATEGORY_DISPLAY } from '../../lib/categoryWords';
import { rewardTypeDefinition } from '../../lib/rewardTypeDefinitions';
import { emblemSrcFor } from '../../lib/theme';
import type { Poll, Reward, Target } from '../../types';
import { fmt, sanitizeMoneyInput } from '../../utils/money';
import { CATEGORIES, stockLeft, type Category, type Model } from './model';

const PRESETS = ['5', '10', '25', '50'];
const TIPS: Record<Category, string> = {
  poll: "Your full donation counts toward polls. If you vote with less, the rest is added to your votes in proportion. If you don't vote, a moderator may assign the amount to a poll.",
  target:
    "Your full donation counts toward targets. If you choose less, the rest is added to your picks in proportion. If you pick none, it goes to this stream's current targets.",
  reward:
    "Your full donation counts toward rewards. Each reward has a fixed price. Any amount you don't use doesn't carry over.",
};
const toCents = (text: string) => Math.round(Number(text) * 100) || 0;
const toText = (cents: number | undefined) => (cents ? (cents / 100).toFixed(2) : '');

function Bar({ value, max, warn }: { value: number; max: number; warn?: boolean }) {
  return (
    <div className="h-2.5 rounded-sm overflow-hidden" style={{ background: 'var(--well)' }}>
      <div
        className="h-full rounded-sm"
        style={{
          width: `${max > 0 ? Math.min(100, (value / max) * 100) : 0}%`,
          background: warn ? 'var(--warn)' : 'var(--grad)',
        }}
      />
    </div>
  );
}

function MoneyField({
  label,
  value,
  onChange,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  className: string;
}) {
  return (
    <input
      aria-label={label}
      inputMode="decimal"
      placeholder="0.00"
      className={`min-w-0 px-3 py-2 font-data text-sm tabular-nums ${className}`}
      value={value}
      onChange={(e) => onChange(sanitizeMoneyInput(e.target.value))}
    />
  );
}

/** Purple fill marks "already in your donation"; gold stays with Review. */
function PickButton({
  picked,
  disabled,
  label,
  onClick,
}: {
  picked: boolean;
  disabled?: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      className={`btrl-button shrink-0 min-h-[44px] ${picked ? 'btrl-button-purple' : 'btrl-button-outline'}`}
      style={{ padding: '6px 16px' }}
      disabled={disabled}
      aria-label={`${picked ? 'Remove' : 'Add'} ${label}`}
      onClick={onClick}
    >
      {picked ? 'Remove' : 'Add'}
    </button>
  );
}

/** A card that folds to one row (D4; D2 in long categories). Absent = always open. */
interface Fold {
  open: boolean;
  toggle: () => void;
}

function CardTitle({
  title,
  fold,
  picked,
  meta,
}: {
  title: string;
  fold?: Fold;
  picked?: boolean;
  meta?: string;
}) {
  if (!fold) return <h3 className="font-data font-bold text-lg leading-tight min-w-0">{title}</h3>;
  return (
    <h3 className="min-w-0 flex-1">
      <button
        aria-expanded={fold.open}
        className="w-full min-h-[44px] flex items-center gap-3 text-left font-data"
        onClick={fold.toggle}
      >
        <span className="flex-1 min-w-0">
          <span className="block font-bold text-lg leading-tight">
            {picked && <span className="text-d-yellow">✓ </span>}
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
    </h3>
  );
}

function PollCard({ m, poll, fold }: { m: Model; poll: Poll; fold?: Fold }) {
  const saved = Object.fromEntries(poll.options.map((o) => [o.id, toText(m.line(o.id)?.cents)]));
  const [text, setText] = useState(saved);
  const changed = poll.options.some((o) => toCents(text[o.id] ?? '') !== toCents(saved[o.id]!));
  const invalid = poll.options.some((o) => {
    const cents = toCents(text[o.id] ?? '');
    return cents > 0 && cents < 100;
  });
  const { setStaged } = m;
  useEffect(() => {
    setStaged(poll.id, changed);
    return () => setStaged(poll.id, false);
  }, [setStaged, poll.id, changed]);
  const confirmed = !changed && poll.options.some((o) => m.line(o.id));
  const lead = Math.max(1, ...poll.options.map((o) => o.votes_cents));
  const title = (
    <CardTitle
      title={poll.title}
      fold={fold}
      picked={poll.options.some((o) => m.line(o.id))}
      meta={`${poll.options.find((o) => o.votes_cents === lead)?.label ?? 'No votes yet'} · ${poll.options.length} options`}
    />
  );
  if (fold && !fold.open) return <article className="btrl-panel px-4 py-2">{title}</article>;
  return (
    <article className="btrl-panel p-4">
      {title}
      {poll.description && (
        <p className="font-body text-sm text-off-white/70 mt-1">{poll.description}</p>
      )}
      <div className="flex flex-col gap-3 mt-3">
        {poll.options.map((o) => (
          <div key={o.id} className="flex items-end gap-3">
            <div className="flex-1 min-w-0 pb-1">
              <div className="flex justify-between gap-3 font-data text-sm mb-1">
                <span className="font-bold min-w-0 break-words">{o.label}</span>
                <span className="tabular-nums text-off-white/70">{fmt(o.votes_cents)}</span>
              </div>
              <Bar value={o.votes_cents} max={lead} />
            </div>
            <MoneyField
              label={`Amount for ${o.label} ($)`}
              className="w-[88px] shrink-0"
              value={text[o.id] ?? ''}
              onChange={(value) => setText((prev) => ({ ...prev, [o.id]: value }))}
            />
          </div>
        ))}
      </div>
      {invalid && (
        <p role="alert" className="font-data text-sm mt-3">
          Each vote needs at least $1.00.
        </p>
      )}
      <button
        className="btrl-button btrl-button-outline w-full mt-4 min-h-[44px]"
        disabled={!changed || invalid}
        onClick={() =>
          poll.options.forEach((o) => {
            const cents = toCents(text[o.id] ?? '');
            if (cents) m.add('poll', o.id, o.label, cents);
            else m.remove(o.id);
          })
        }
      >
        {confirmed ? 'Votes confirmed' : 'Confirm this poll'}
      </button>
    </article>
  );
}

function TargetCard({ m, target, fold }: { m: Model; target: Target; fold?: Fold }) {
  const line = m.line(target.id);
  const [text, setText] = useState(toText(line?.cents));
  const cents = toCents(text);
  const title = (
    <CardTitle
      title={target.title}
      fold={fold}
      picked={!!line}
      meta={`${fmt(target.current_cents)} of ${fmt(target.target_cents)}`}
    />
  );
  if (fold && !fold.open) return <article className="btrl-panel px-4 py-2">{title}</article>;
  return (
    <article className="btrl-panel p-4">
      {title}
      {target.description && (
        <p className="font-body text-sm text-off-white/70 mt-1">{target.description}</p>
      )}
      <div className="mt-3">
        <Bar value={target.current_cents} max={target.target_cents} />
      </div>
      <div className="flex justify-between gap-3 font-data text-sm tabular-nums mt-1">
        <span className="text-d-yellow">{fmt(target.current_cents)} raised</span>
        <span className="text-static-value">Target: {fmt(target.target_cents)}</span>
      </div>
      <div className="flex gap-2 mt-2">
        <MoneyField
          label={`Amount for ${target.title} ($)`}
          className="flex-1"
          value={text}
          onChange={(value) => {
            setText(value);
            if (line && toCents(value) >= 100) m.setCents(target.id, toCents(value));
          }}
        />
        <PickButton
          picked={!!line}
          label={target.title}
          disabled={!line && cents > 0 && cents < 100}
          onClick={() => {
            if (line) {
              m.remove(target.id);
              setText('');
              return;
            }
            // An empty field takes what the category has left, else $5.
            const left = m.amountCents - m.used.target;
            const add = cents || (left >= 100 ? left : 500);
            m.add('target', target.id, target.title, add);
            setText(toText(add));
          }}
        />
      </div>
    </article>
  );
}

function RewardCard({ m, reward, fold }: { m: Model; reward: Reward; fold?: Fold }) {
  const left = stockLeft(reward);
  const picked = !!m.line(reward.id);
  const type =
    reward.type === 'CUSTOM' && reward.custom_type_label
      ? reward.custom_type_label
      : reward.type.charAt(0) + reward.type.slice(1).toLowerCase();
  const title = (
    <CardTitle
      title={reward.title}
      fold={fold}
      picked={picked}
      meta={`${fmt(reward.cost_cents)}${left === 0 ? ' · none left' : ''}`}
    />
  );
  if (fold && !fold.open) return <article className="btrl-panel px-4 py-2">{title}</article>;
  return (
    <article className="btrl-panel p-4">
      {reward.image_url && (
        <img src={reward.image_url} alt="" className="w-full h-36 object-cover rounded-sm mb-3" />
      )}
      <div className="flex justify-between gap-3">
        {title}
        <span className="font-display text-2xl leading-none text-d-yellow">
          {fmt(reward.cost_cents)}
        </span>
      </div>
      {reward.description && (
        <p className="font-body text-sm text-off-white/70 mt-1">{reward.description}</p>
      )}
      <div className="flex items-center justify-between gap-3 mt-3">
        <span className="flex items-center gap-3 font-data text-sm">
          <span
            className="px-3 py-0.5 rounded-sm"
            style={{ background: 'var(--info-tint-strong)' }}
            title={rewardTypeDefinition(reward.type)}
          >
            {type}
          </span>
          {left !== null && (left === 0 ? 'None left' : `${left} left`)}
        </span>
        <PickButton
          picked={picked}
          disabled={left === 0}
          label={reward.title}
          onClick={() =>
            picked
              ? m.remove(reward.id)
              : m.add('reward', reward.id, reward.title, reward.cost_cents)
          }
        />
      </div>
    </article>
  );
}

/** The total raised is in the navbar on every donor page (NavTotal.tsx), so not here. */
function Charity({ m, className }: { m: Model; className: string }) {
  return <p className={`font-body text-sm ${className}`}>Raising money for {m.charity}</p>;
}

type HeaderKind = 'split' | 'strip' | 'bar';
/** Folding 'long': only categories with more cards than this. */
const LONG_LIST = 5;

/** D's variations (see index.tsx). */
export function VariantD({
  m,
  header = 'split',
  folded = 'never',
  stickyHeadings = false,
}: {
  m: Model;
  header?: HeaderKind;
  folded?: 'never' | 'long' | 'always';
  stickyHeadings?: boolean;
}) {
  const { resolved, season } = useTheme();
  const [tab, setTab] = useState<Category>('poll');
  // A tab opened from far down the page starts at its own top, under the tabs.
  const [tabsTop, setTabsTop] = useState<HTMLDivElement | null>(null);
  const [jump, setJump] = useState(0);
  useEffect(() => {
    if (jump && tabsTop && tabsTop.getBoundingClientRect().top < 74) tabsTop.scrollIntoView();
  }, [jump, tabsTop]);
  const preset = PRESETS.includes(m.amount);
  /**
   * Folded cards: the first of each column starts open. 'always' keeps one open per
   * column; 'long' leaves the others open, so the card just clicked never jumps.
   */
  const [openIds, setOpenIds] = useState<Partial<Record<Category, string[]>>>({});
  const fold = (c: Category, id: string, list: { id: string }[]): Fold | undefined => {
    if (folded === 'never' || (folded === 'long' && list.length <= LONG_LIST)) return undefined;
    const ids = openIds[c] ?? list.slice(0, 1).map((row) => row.id);
    const open = ids.includes(id);
    const next = open ? ids.filter((x) => x !== id) : folded === 'long' ? [...ids, id] : [id];
    return { open, toggle: () => setOpenIds((prev) => ({ ...prev, [c]: next })) };
  };
  /** D3 on phones: the amount choices open above the bar. */
  const [editing, setEditing] = useState(false);
  const cards: Record<Category, React.ReactNode> = {
    poll: m.polls.map((p) => (
      <PollCard key={p.id} m={m} poll={p} fold={fold('poll', p.id, m.polls)} />
    )),
    target: m.targets.map((t) => (
      <TargetCard key={t.id} m={m} target={t} fold={fold('target', t.id, m.targets)} />
    )),
    reward: m.rewards.map((r) => (
      <RewardCard key={r.id} m={m} reward={r} fold={fold('reward', r.id, m.rewards)} />
    )),
  };
  const usedText = (c: Category) => `${fmt(m.used[c])} of ${fmt(m.amountCents)}`;
  const pickedText = (c: Category) => {
    const picked = m.lines.filter((l) => l.category === c);
    if (picked.length === 0) return 'nothing picked';
    return picked.length === 1 ? picked[0]!.label : `${picked.length} picked`;
  };

  /** D2 and D3 have no Skip in the header: with nothing picked, the bar's button is it. */
  const skipInBar = header !== 'split' && m.lines.length === 0;
  const streams = (
    <div
      role="group"
      aria-label="Stream"
      className="flex flex-wrap justify-center lg:justify-start gap-2"
    >
      {m.event.channels.map((c, i) => {
        const on = c.id === m.streamId;
        return (
          <button
            key={c.id}
            aria-pressed={on}
            className="font-data font-bold text-sm uppercase px-4 min-h-[44px] lg:min-h-[40px] rounded-sm"
            style={{
              background: on ? 'var(--accent)' : 'var(--border)',
              color: on ? 'var(--cta-text)' : undefined,
            }}
            onClick={() => m.setStream(c.id)}
          >
            Stream {i + 1}
          </button>
        );
      })}
    </div>
  );
  const presets = PRESETS.map((value) => {
    const on = m.amount === value;
    return (
      <button
        key={value}
        aria-pressed={on}
        className={`btrl-button min-h-[47px] ${on ? 'btrl-button-purple' : 'btrl-button-outline'}`}
        style={{ padding: '6px 4px' }}
        onClick={() => m.setAmount(value)}
      >
        ${value}
      </button>
    );
  });
  const other = (placeholder: string, className: string) => (
    <input
      aria-label="Other amount ($)"
      inputMode="decimal"
      placeholder={placeholder}
      className={`${className} min-w-0 px-3 py-2 min-h-[44px] font-body text-sm`}
      value={preset ? '' : m.amount}
      onChange={(e) => m.setAmount(sanitizeMoneyInput(e.target.value))}
    />
  );
  const amountError = !m.validAmount && (
    <p role="alert" className="font-data text-sm mt-2">
      Minimum donation amount is $1.00.
    </p>
  );

  return (
    // --nav-stick: the part of the navbar that stays on screen (NavTotal.tsx).
    <div className="[--nav-stick:53px] lg:[--nav-stick:73px]">
      <div className="max-w-[1304px] mx-auto px-4 lg:px-8 pb-10">
        {header === 'split' && (
          <header className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 lg:gap-10 pt-5 pb-5 lg:py-6">
            <div className="flex items-center justify-center lg:justify-start gap-5 text-center lg:text-left">
              <img
                src={emblemSrcFor(resolved, season)}
                alt=""
                className="hidden lg:block w-28 h-28 shrink-0"
              />
              <div className="min-w-0">
                <h1 className="font-display text-4xl lg:text-5xl leading-none">{m.event.name}</h1>
                <Charity m={m} className="mt-1 lg:mt-2" />
                <div className="mt-3">{streams}</div>
              </div>
            </div>

            <div className="lg:w-[520px] shrink-0">
              <div className="grid grid-cols-4 lg:grid-cols-[repeat(4,1fr)_170px] gap-2">
                {presets}
                {other('Other amount ($)', 'col-span-4 lg:col-span-1')}
              </div>
              {amountError}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mt-3">
                <p className="font-body text-sm">
                  With incentives you can use your donation value up to three times!
                </p>
                <button
                  className="btrl-button btrl-button-outline shrink-0 min-h-[44px]"
                  disabled={!m.validAmount}
                  onClick={m.skip}
                >
                  Skip incentives →
                </button>
              </div>
            </div>
          </header>
        )}
        {header === 'strip' && (
          <header className="grid grid-cols-[1fr_auto] lg:flex lg:items-center gap-x-4 lg:gap-x-8 gap-y-3 py-3 lg:py-4 items-center">
            <div className="min-w-0 lg:mr-auto">
              <h1 className="font-display text-2xl lg:text-4xl leading-none">{m.event.name}</h1>
              <p className="font-body text-sm mt-1">For {m.charity}</p>
            </div>
            <div className="shrink-0">{streams}</div>
            <div className="col-span-2 lg:w-[460px]">
              <div className="grid grid-cols-5 gap-1.5 lg:gap-2">
                {presets}
                {other('Other', 'px-2')}
              </div>
              {amountError}
            </div>
          </header>
        )}
        {header === 'bar' && (
          <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 lg:gap-10 py-4 text-center lg:text-left">
            <div className="flex items-center justify-center lg:justify-start gap-5">
              <img
                src={emblemSrcFor(resolved, season)}
                alt=""
                className="hidden lg:block w-20 h-20 shrink-0"
              />
              <div>
                <h1 className="font-display text-4xl lg:text-5xl leading-none">{m.event.name}</h1>
                <Charity m={m} className="mt-1 lg:mt-2" />
              </div>
            </div>
            {streams}
          </header>
        )}

        {/* Phones and tablets: the three columns become tabs that stay in reach. */}
        <div ref={setTabsTop} className="scroll-mt-[var(--nav-stick)]" />
        <div
          role="group"
          aria-label="Incentive categories"
          className="lg:hidden sticky top-[var(--nav-stick)] z-20 grid grid-cols-3 gap-2 -mx-4 px-4 py-2"
          style={{ background: 'var(--bg)' }}
        >
          {CATEGORIES.map((c) => {
            const on = tab === c;
            const over = m.used[c] > m.amountCents;
            return (
              <button
                key={c}
                aria-pressed={on}
                className="min-w-0 text-left px-2.5 py-1.5 rounded-sm font-data text-sm"
                style={{
                  background: on ? 'var(--accent)' : over ? 'var(--warn-tint)' : 'var(--border)',
                  color: on ? 'var(--cta-text)' : over ? 'var(--warn-text)' : undefined,
                }}
                onClick={() => {
                  setTab(c);
                  setJump((n) => n + 1);
                }}
              >
                <span className="block font-bold">
                  {CATEGORY_DISPLAY[c]}
                  {over && ' !'}
                </span>
                <span className="block tabular-nums">{fmt(m.used[c])}</span>
                {/* The tabs stick, so each category's progress follows the scroll. */}
                <span
                  data-testid={`tab-bar-${c}`}
                  className="block h-2 mt-1 rounded-sm overflow-hidden"
                  style={{ background: on ? 'rgb(var(--ink-rgb) / 0.25)' : 'var(--track)' }}
                >
                  <span
                    className="block h-full rounded-sm"
                    style={{
                      width: `${m.amountCents ? Math.min(100, (m.used[c] / m.amountCents) * 100) : 0}%`,
                      background: on ? 'var(--cta-text)' : over ? 'var(--warn)' : 'var(--grad)',
                    }}
                  />
                </span>
              </button>
            );
          })}
        </div>

        {/* Sticky headings need equal-height columns: a heading only sticks inside its own. */}
        <div className={`grid lg:grid-cols-3 gap-5 ${stickyHeadings ? '' : 'items-start'}`}>
          {CATEGORIES.map((c) => {
            const over = m.used[c] > m.amountCents;
            return (
              <section
                key={c}
                aria-label={CATEGORY_DISPLAY[c]}
                className={`min-w-0 flex-col gap-4 ${tab === c ? 'flex' : 'hidden lg:flex'}`}
              >
                <div
                  data-testid={`heading-${c}`}
                  className={`max-lg:mt-2 ${stickyHeadings ? 'lg:sticky lg:top-[var(--nav-stick)] lg:z-10 lg:-mx-2.5 lg:px-2.5 lg:py-3 lg:bg-[var(--bg)]' : ''}`}
                >
                  <div className="flex items-end justify-between gap-3 mb-1">
                    <h2 className="font-display text-3xl leading-none flex items-center gap-2">
                      {CATEGORY_DISPLAY[c]}
                      {/* Opens on hover, focus or tap. Below lg: a finger-sized target, and
                          the box shifts right so it stays on a 320px screen. */}
                      <span className="inline-flex normal-case max-lg:[&>span]:p-3.5 max-lg:[&>span]:-m-3.5 max-lg:[&_[role=tooltip]]:-translate-x-1/4">
                        <InfoTip below text={TIPS[c]} />
                      </span>
                    </h2>
                    <span
                      className="font-data font-bold text-sm tabular-nums"
                      style={{ color: over ? 'var(--warn-text)' : 'var(--accent-text)' }}
                    >
                      {usedText(c)}
                    </span>
                  </div>
                  <div className="hidden lg:block">
                    <Bar value={m.used[c]} max={m.amountCents} warn={over} />
                  </div>
                </div>
                {cards[c]}
              </section>
            );
          })}
        </div>
      </div>

      <div
        className="sticky bottom-0 z-30 border-t"
        style={{
          background: 'var(--surface-raised)',
          borderColor: 'var(--border-strong)',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        {header === 'bar' && editing && (
          <div id="amount-choices" className="lg:hidden px-4 pt-3">
            <div className="grid grid-cols-5 gap-1.5">
              {presets}
              {other('Other', 'px-2')}
            </div>
            {amountError}
          </div>
        )}
        <div className="max-w-[1304px] mx-auto px-4 lg:px-8 py-3 flex items-center justify-between gap-4 lg:gap-8">
          {header === 'bar' && (
            <>
              <button
                className="lg:hidden text-left font-data text-sm shrink-0 min-h-[44px]"
                aria-expanded={editing}
                aria-controls="amount-choices"
                onClick={() => setEditing((v) => !v)}
              >
                <span className="block leading-tight underline">
                  {editing ? 'Done' : 'Change amount'}
                </span>
                <span className="block font-display text-2xl leading-none text-d-yellow">
                  {fmt(m.amountCents)}
                </span>
              </button>
              <div className="hidden lg:block w-[400px] shrink-0">
                <div className="grid grid-cols-5 gap-2">
                  {presets}
                  {other('Other', '')}
                </div>
                {amountError}
              </div>
            </>
          )}
          {header !== 'bar' && (
            <div className="font-data text-sm shrink-0">
              <span className="block leading-tight">Donation</span>
              <span className="block font-display text-2xl leading-none text-d-yellow">
                {fmt(m.amountCents)}
              </span>
            </div>
          )}
          {CATEGORIES.map((c) => (
            <div
              key={c}
              className={`hidden flex-1 min-w-0 font-data text-sm leading-tight ${header === 'bar' ? 'xl:block' : 'lg:block'}`}
            >
              <span className="block truncate">
                <strong>{CATEGORY_DISPLAY[c]}:</strong> {pickedText(c)}
              </span>
              <span
                className="block tabular-nums"
                style={{ color: m.used[c] > m.amountCents ? 'var(--warn-text)' : undefined }}
              >
                {usedText(c)}
              </span>
            </div>
          ))}
          {m.over ? (
            <button
              className="btrl-button min-h-[48px] max-sm:px-3 max-sm:text-sm max-sm:leading-tight"
              onClick={m.raise}
            >
              Raise my donation to {fmt(m.needed)}
            </button>
          ) : (
            <button
              className="btrl-button shrink-0 min-h-[48px] min-w-[140px]"
              disabled={!m.canReview}
              onClick={skipInBar ? m.skip : m.review}
            >
              {skipInBar ? 'Skip incentives →' : 'Review →'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export const VariantD2 = ({ m }: { m: Model }) => (
  <VariantD m={m} header="strip" folded="long" stickyHeadings />
);
export const VariantD3 = ({ m }: { m: Model }) => <VariantD m={m} header="bar" />;
export const VariantD4 = ({ m }: { m: Model }) => <VariantD m={m} folded="always" />;
