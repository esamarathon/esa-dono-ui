// PROTOTYPE — THROWAWAY (#576). The Review step after D2, from the Penpot "Review" boards:
// details on the left, payment on the right; on phones payment comes first and the pay
// button sticks to the bottom. Paying is a stub.
import { useEffect, useRef } from 'react';
import InfoTip from '../../components/InfoTip';
import { CATEGORY_DISPLAY } from '../../lib/categoryWords';
import { fmt } from '../../utils/money';
import { CATEGORIES, type Model } from './model';
import { reviewOf, type ReviewRow } from './review';
import { useSite } from './site';

function Row({ row, toggle }: { row: ReviewRow; toggle: () => void }) {
  const rest = row.removed ? 0 : row.restCents;
  const total = row.pickCents + rest;
  const what = row.auto ? row.label : `the extra ${fmt(row.restCents)} for ${row.label}`;
  const button = row.restCents > 0 && (
    <button
      type="button"
      className={`btrl-button btrl-button-outline shrink-0 min-h-[44px] ${row.removed ? '' : 'min-w-[44px]'}`}
      style={{ padding: row.removed ? '4px 14px' : '4px' }}
      aria-label={`${row.removed ? 'Undo: keep' : 'Remove'} ${what}`}
      onClick={toggle}
    >
      {row.removed ? 'Undo' : '✕'}
    </button>
  );
  if (row.auto)
    return (
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className={row.removed ? 'line-through opacity-70' : ''}>
            <strong className="font-data text-lg leading-tight">{row.label}</strong>{' '}
            <span className="font-data text-sm">(auto-assigned)</span>
          </p>
          {!row.removed && !!row.otherCents && (
            <p className="font-body text-sm">
              It only needs {fmt(row.needsCents!)} more. The other {fmt(row.otherCents)} goes to
              other targets.
            </p>
          )}
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <strong className="font-display text-2xl leading-none text-d-yellow">{fmt(total)}</strong>
          {button}
        </div>
      </div>
    );
  return (
    <div>
      <div className="flex justify-between items-baseline gap-3">
        <strong className="font-data text-lg leading-tight min-w-0 break-words">{row.label}</strong>
        <strong className="font-display text-2xl leading-none text-d-yellow">{fmt(total)}</strong>
      </div>
      {!!row.otherCents && (
        <p className="font-body text-sm mt-1">
          It only needs {fmt(row.needsCents!)} more. The other {fmt(row.otherCents)} goes to other
          targets.
        </p>
      )}
      {row.restCents > 0 && (
        <>
          <div aria-hidden="true" className="h-2.5 mt-2 rounded overflow-hidden bg-d-yellow/35">
            <div
              className="h-full bg-d-yellow"
              style={{ width: `${(row.pickCents / total) * 100}%` }}
            />
          </div>
          <div className="flex items-center justify-between gap-3 mt-1 font-data text-sm">
            <strong>
              <span className="sr-only">Your pick: </span>
              {fmt(row.pickCents)}
            </strong>
            <span className="flex items-center gap-3">
              <span className={row.removed ? 'line-through opacity-70' : ''}>
                <span className="sr-only">Rest of your donation: </span>+{fmt(row.restCents)}
              </span>
              {button}
            </span>
          </div>
        </>
      )}
    </div>
  );
}

const field = 'block w-full px-3 py-2 mt-1 scroll-mt-28';

export default function ReviewStep({ m, onBack }: { m: Model; onBack: () => void }) {
  const { prefs } = useSite();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);
  const auto = prefs.auto !== 'off';
  const review = reviewOf(m, m.removed, { auto, walletCents: (Number(prefs.wallet) || 0) * 100 });
  const { donor, setDonor } = m;
  const stream = m.event.channels.findIndex((c) => c.id === m.streamId) + 1;
  const plan = review?.plan;
  const rows = review?.rows ?? [];
  // Reachable with browser Forward after changing the amount.
  const blocked = !plan || m.over;
  const payText = plan
    ? `Confirm & donate ${fmt(plan.new_money_cents)}${plan.requires_shipping ? ' + shipping' : ''}`
    : 'Confirm & donate';
  const pay = (className: string) =>
    blocked ? (
      <button
        type="button"
        className={`btrl-button w-full min-h-[52px] ${className}`}
        onClick={m.over ? m.raise : onBack}
      >
        {m.over ? `Raise my donation to ${fmt(m.needed)}` : 'Go back and set an amount'}
      </button>
    ) : (
      <button
        type="submit"
        form="proto-review"
        className={`btrl-button w-full min-h-[52px] ${className}`}
      >
        {payText}
      </button>
    );

  return (
    <div className="[--nav-stick:53px] lg:[--nav-stick:73px]">
      <div className="max-w-[1164px] mx-auto px-4 lg:px-8 pt-4 lg:pt-5 pb-8">
        <button
          type="button"
          className="font-data font-bold text-sm min-h-[44px]"
          style={{ color: 'var(--link)' }}
          onClick={onBack}
        >
          ← Edit amount or incentives
        </button>
        <h1
          ref={heading}
          tabIndex={-1}
          className="font-display text-3xl leading-none mb-3 outline-none"
        >
          Review
        </h1>
        <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)] gap-5 lg:gap-6 items-start">
          <form
            id="proto-review"
            aria-label="Your donation"
            className="btrl-panel p-4 lg:p-6 lg:order-2 lg:sticky lg:top-[calc(var(--nav-stick)+16px)]"
            onSubmit={(e) => {
              e.preventDefault();
              m.pay(
                `Prototype stub: opens Stripe Checkout for ${fmt(plan!.new_money_cents)}. Nothing was charged.`,
              );
            }}
          >
            <div className="flex items-center justify-between gap-3 mb-3">
              <h2 className="font-data font-bold text-sm uppercase">Your donation</h2>
              <strong className="font-display text-3xl leading-none text-d-yellow">
                {fmt(m.amountCents)}
              </strong>
            </div>
            {plan && (plan.wallet_applied_cents > 0 || plan.requires_shipping) && (
              <dl className="font-data text-sm mb-3 space-y-1">
                {plan.wallet_applied_cents > 0 && (
                  <>
                    <div className="flex justify-between gap-3">
                      <dt>Wallet credit applied</dt>
                      <dd>−{fmt(plan.wallet_applied_cents)}</dd>
                    </div>
                    <div className="flex justify-between gap-3 font-bold">
                      <dt>You pay</dt>
                      <dd>{fmt(plan.new_money_cents)}</dd>
                    </div>
                  </>
                )}
                {plan.requires_shipping && (
                  <div className="flex justify-between gap-3">
                    <dt>Shipping</dt>
                    <dd className="text-right">Added at payment, on top of your donation</dd>
                  </div>
                )}
              </dl>
            )}
            {blocked && (
              <p role="alert" className="font-data text-sm mb-3">
                {m.over
                  ? `Your incentives add up to ${fmt(m.needed)}, more than your ${fmt(m.amountCents)} donation.`
                  : 'Minimum donation amount is $1.00.'}
              </p>
            )}
            <div className="font-data text-sm mb-3">
              <label htmlFor="proto-email">Email address (required)</label>{' '}
              <InfoTip
                below
                text="We use your email to identify your donation, take payment through Stripe, and send your donation email. The link in it unlocks your wallet. We never use it for marketing."
              />
              <input
                id="proto-email"
                type="email"
                required
                autoComplete="email"
                className={field}
                value={donor.email}
                onChange={(e) => setDonor({ ...donor, email: e.target.value })}
              />
            </div>
            <label className="block font-data text-sm mb-3">
              Display name (optional; empty = Anonymous)
              <input
                className={field}
                maxLength={60}
                value={donor.name}
                onChange={(e) => setDonor({ ...donor, name: e.target.value })}
              />
            </label>
            <label className="block font-data text-sm">
              Message (optional)
              <textarea
                className={field}
                rows={3}
                maxLength={500}
                value={donor.message}
                onChange={(e) => setDonor({ ...donor, message: e.target.value })}
              />
            </label>
            <p className="font-data text-sm text-right tabular-nums">{donor.message.length}/500</p>
            <p className="font-data text-sm mt-1">
              You are donating to <strong>{m.event.name}</strong>
              {stream > 0 && ` — Stream ${stream}`}
            </p>
            {/* Sticks to the window's bottom edge when the card is taller than the window. */}
            <div
              className="max-lg:hidden sticky bottom-0 -mx-6 -mb-6 px-6 pt-3 pb-5 mt-2 rounded-b-sm"
              style={{ background: 'var(--surface-raised)' }}
            >
              {pay('')}
            </div>
          </form>

          <section aria-label="Your incentives" className="min-w-0 flex flex-col gap-4">
            {rows.some((r) => !r.auto && r.restCents > 0) && (
              <div aria-hidden="true" className="flex flex-wrap gap-x-6 gap-y-1 font-data text-sm">
                <span className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded-sm bg-d-yellow" />
                  Your pick
                </span>
                <span className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded-sm bg-d-yellow/35" />
                  Rest of your donation
                </span>
              </div>
            )}
            {CATEGORIES.map((c) => {
              const mine = rows.filter((r) => r.category === c);
              if (mine.length === 0) return null;
              return (
                <section
                  key={c}
                  aria-label={`${CATEGORY_DISPLAY[c]} review`}
                  className="btrl-panel p-4"
                >
                  <h2 className="font-data font-bold text-sm uppercase mb-1">
                    {CATEGORY_DISPLAY[c]}
                  </h2>
                  <div className="flex flex-col gap-4">
                    {mine.map((row) => (
                      <Row key={row.key} row={row} toggle={() => m.toggleRemoved(row.key)} />
                    ))}
                  </div>
                </section>
              );
            })}
            {!auto && m.used.target === 0 && m.targets[0] && (
              <p className="font-body text-sm">
                Your {fmt(m.amountCents)} also goes toward <strong>{m.targets[0].title}</strong>,
                this stream's current target.
              </p>
            )}
          </section>
        </div>
      </div>
      <div
        className="lg:hidden sticky bottom-0 z-30 border-t px-4 py-3"
        style={{
          background: 'var(--surface-raised)',
          borderColor: 'var(--border-strong)',
          paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
        }}
      >
        {pay('')}
      </div>
    </div>
  );
}
