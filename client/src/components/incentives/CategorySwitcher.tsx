import type { ReactNode } from 'react';
import { isPollOpen, sellableUnits } from '@dono/shared';
import { useDraftPledge } from '../../context/DraftPledgeContext';
import { CATEGORY_DISPLAY, CATEGORY_TABS, CATEGORY_TIP } from '../../lib/categoryWords';
import { siblingQuantity, stepperMax } from '../../lib/rewardVariants';
import InfoTip from '../InfoTip';
import ProgressBar from '../ProgressBar';
import type { PoolCategory } from '@dono/shared';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

/**
 * Per category, something the donor can pick right now (#529): the empty-
 * category glow must not fire for an empty list, for one where everything is
 * sold out, closed or complete, or while the catalog is still loading (the
 * lists are empty then). The rules are the incentive lists' own: RewardList's
 * Add (active reward and variant, stock and caps leave room), PollList's rows
 * (an open poll with a pickable option or its write-in) and TargetList's add
 * row (active and not complete). One computation for every meter (#576 e).
 */
// Context hooks share the provider module; they do not define render components.
// eslint-disable-next-line react-refresh/only-export-components
export function usePickable(): Record<PoolCategory, boolean> {
  const { rewards, polls, targets, selections } = useDraftPledge();
  return {
    reward: rewards.some(
      (r) =>
        r.is_active !== false &&
        sellableUnits(r).some(
          (u) =>
            u.variant?.is_active !== false &&
            stepperMax(r, u.variant, siblingQuantity(selections, r.id, u.variant?.id ?? null)) > 0,
        ),
    ),
    poll: polls.some(
      (p) =>
        isPollOpen({ is_active: p.is_active !== false, ends_at: p.ends_at }) &&
        (p.options.some((o) => o.status !== 'REJECTED') || p.allow_custom_entries === true),
    ),
    target: targets.some((g) => g.is_active !== false && !g.is_complete),
  };
}

/** One category's pool usage against the donation amount (#517). */
// eslint-disable-next-line react-refresh/only-export-components
export function useCategoryUsage(category: PoolCategory) {
  const { draft, plan, loading } = useDraftPledge();
  const used = plan?.usage_cents[category] ?? 0;
  const amount = draft?.amountCents ?? 0;
  const over = (plan?.overage_cents[category] ?? 0) > 0;
  return { used, amount, over, loading, planned: !!plan };
}

/** "Clear targets" / "Clear rewards" in a category heading and "Remove my votes"
 *  in a poll (#518): a text control, so the heading keeps its height when it appears. */
export function ClearControl({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="font-data font-bold text-sm uppercase underline underline-offset-2"
      style={{ color: 'var(--link)' }}
    >
      {children}
    </button>
  );
}

/**
 * One progress bar for one category's pool (#517). It carries the #529
 * empty-bar glow: an unused category with something to pick right now lights
 * the edge of its dark bar — every column heading on desktop, every unselected
 * tab below 1024px — and a category with nothing to pick stays dark (#576 a/b).
 */
export function CategoryMeter({
  category,
  selected = false,
  mode,
}: {
  category: PoolCategory;
  /** The tab form glows only while unselected; the desktop heading has no selection (#576 a). */
  selected?: boolean;
  /** `heading` bars sit under the column heading (desktop); `tab` bars ride the tabs. */
  mode: 'heading' | 'tab';
}) {
  const { used, amount, over, loading, planned } = useCategoryUsage(category);
  const pickable = usePickable()[category];
  const onAccent = mode === 'tab' && selected;
  return (
    <ProgressBar
      // The selected tab is filled with the accent, where the error red is
      // nearly invisible: a frame in the page colour sets it apart.
      className={`mt-1 ${over && onAccent ? 'rounded-sm ring-2 ring-[var(--bg)]' : ''}`}
      value={used}
      max={amount}
      animateOnChange={false}
      // Over budget is an error (it replaces the warn tone of #574). On the
      // accent fill any other bar takes the CTA ink, like the tab's text.
      fillColor={over ? 'var(--danger-text)' : onAccent ? 'var(--cta-text)' : undefined}
      emptyGlow={planned && !loading && used === 0 && pickable && (mode === 'heading' || !selected)}
    />
  );
}

/**
 * The category heading that stays in view while its cards scroll (#576
 * decision 3): the category's word and info tooltip (#575 copy, kept), the pool
 * usage, the clear control (#518, rendered only when there is something to
 * clear — #576 d) and the pool meter. Below 1024px the meter rides the tab
 * instead, so the heading's own bar is desktop-only (#576 decision 4).
 */
export function CategoryHeading({
  category,
  actions,
}: {
  category: PoolCategory;
  actions?: ReactNode;
}) {
  const { used, amount, over } = useCategoryUsage(category);
  /** Why every other target's Add is off. */
  const usedUp = category === 'target' && !over && amount > 0 && used === amount;
  return (
    <div
      className="max-lg:mt-2 lg:sticky lg:top-[var(--nav-bottom)] lg:z-10 lg:-mx-2.5 lg:px-2.5 lg:py-3 lg:bg-[var(--bg)]"
      data-testid="category-heading"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-3 mb-2">
        <div className="flex items-center gap-2">
          <h2 className="font-display text-3xl uppercase text-off-white">
            {CATEGORY_DISPLAY[category]}
          </h2>
          <InfoTip below text={CATEGORY_TIP[category]} />
        </div>
        <div className="flex items-center gap-3">
          {actions}
          <span
            className="font-data font-bold text-sm tabular-nums"
            style={{ color: over ? 'var(--danger-text)' : undefined }}
          >
            {usedUp ? `Budget used · ${fmt(used)}` : `${fmt(used)} of ${fmt(amount)}`}
            {/* Over budget is marked in the label, never signalled by colour
                alone (#574). */}
            {over && (
              <>
                {' '}
                <span aria-hidden="true">!</span>
                <span className="sr-only">, over budget</span>
              </>
            )}
          </span>
        </div>
      </div>
      <div className="hidden lg:block">
        <CategoryMeter category={category} mode="heading" />
      </div>
    </div>
  );
}

/**
 * The one category switcher (#576 e): three tabs below 1024px, each with its
 * own pool meter, which stay in view while the cards scroll (#576 decision 4).
 * One copy of the switcher and one category mapping (CATEGORY_TABS) replace the
 * two switchers of the old pool bar.
 */
function CategoryTab({
  category,
  tab,
}: {
  category: PoolCategory;
  tab: 'rewards' | 'polls' | 'targets';
}) {
  const { draft, setTab } = useDraftPledge();
  const { used, over } = useCategoryUsage(category);
  const selected = draft?.tab === tab;
  return (
    <button
      type="button"
      aria-pressed={selected}
      className="flex flex-col min-w-0 px-2 py-2 rounded-sm text-left font-data text-sm"
      style={{
        // The selected tab takes the accent with the CTA ink (#529), an
        // over-budget one the error tint. Its text keeps the normal ink: the
        // error red is below AA on its own tint.
        background: selected ? 'var(--accent)' : over ? 'var(--danger-tint)' : 'var(--border)',
        color: selected ? 'var(--cta-text)' : undefined,
      }}
      onClick={() => setTab(tab)}
    >
      <span className="block font-bold truncate">
        {CATEGORY_DISPLAY[category]}
        {over && (
          <>
            {' '}
            <span aria-hidden="true">!</span>
          </>
        )}
      </span>
      <span className="block tabular-nums">
        {fmt(used)}
        {over && <span className="sr-only">, over budget</span>}
      </span>
      {/* The tabs stick, so each category's bar follows the scroll. */}
      <CategoryMeter category={category} selected={selected} mode="tab" />
    </button>
  );
}

/**
 * The one category switcher (#576 e): three tabs below 1024px, each with its
 * own pool meter, which stay in view while the cards scroll (#576 decision 4).
 * One copy of the switcher and one category mapping (CATEGORY_TABS) replace the
 * two switchers of the old pool bar.
 */
export function CategorySwitcher() {
  return (
    <div
      role="group"
      aria-label="Incentive categories"
      className="lg:hidden sticky top-[var(--nav-bottom)] z-20 grid grid-cols-3 gap-2 -mx-4 px-4 py-2"
      style={{ background: 'var(--bg)' }}
    >
      {CATEGORY_TABS.map(({ category, tab }) => (
        <CategoryTab key={category} category={category} tab={tab} />
      ))}
    </div>
  );
}
