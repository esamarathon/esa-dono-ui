import { useEffect, useRef, useState } from 'react';
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom';
import { getPledge, cancelPledge, reconcilePledge } from '../api/pledge';
import { isSessionActive } from '../utils/authToken';
import { track } from '../lib/tracing';
import LoadingSpinner from '../components/LoadingSpinner';
import Card from '../components/Card';
import { CheckIcon } from '../components/icons';
import PledgeReview from '../components/PledgeReview';
import { useOptionalDraftPledge } from '../context/DraftPledgeContext';
import { setReceiptEvent } from '../lib/navbarEvent';
import type { Pledge } from '../types';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

const POLL_INTERVAL_MS = 2000;
const POLL_MAX_ATTEMPTS = 15;

export default function PledgeReturn() {
  const { token } = useParams();
  const draftFlow = useOptionalDraftPledge();
  const paymentObserver = draftFlow?.paymentObserver;
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isCancelReturn = searchParams.get('cancelled') === '1';
  const [pledge, setPledge] = useState<Pledge | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const attempts = useRef(0);

  // The navbar shows this donation's own Event on the receipt (#581 decisions
  // 4 and 6) — even when another Event is active or none is — pinned while
  // this page is mounted.
  useEffect(() => {
    const event =
      pledge?.event_slug && pledge.event_name
        ? { name: pledge.event_name, slug: pledge.event_slug }
        : null;
    setReceiptEvent(event);
    return () => setReceiptEvent(null);
  }, [pledge?.event_name, pledge?.event_slug]);

  useEffect(() => {
    if (!token) {
      setError('No donation token provided.');
      return;
    }
    track('pledge_return', { 'pledge.token': token });
    const observe = paymentObserver?.(token);

    let cancelled = false;
    let first = true;
    attempts.current = 0;
    let timer: ReturnType<typeof setTimeout>;

    const poll = async () => {
      if (cancelled) return;
      attempts.current += 1;
      try {
        let data: Pledge;
        if (first && isCancelReturn) {
          first = false;
          try {
            data = await cancelPledge(token);
          } catch {
            data = await getPledge(token);
          }
        } else data = await getPledge(token);
        if (
          !['FULFILLED', 'LEGACY_PAID', 'PAYMENT_REVIEW', 'NON_PAYMENT'].includes(
            data.payment_state,
          )
        ) {
          try {
            data = await reconcilePledge(token);
          } catch {
            data = await getPledge(token);
          }
        }
        if (cancelled) return;
        setPledge(data);
        observe?.(data);

        if (data.payment_state === 'FULFILLED') {
          // Never auto-authenticate from a pledge return — that would let
          // anyone gain a session by paying to someone else's email (#48).
          // The magic link (emailed on every donation) is the only way to
          // establish a new session. But if this browser already has an
          // active session (a returning, logged-in donor), just take them
          // straight to their wallet — no need to make them click the link
          // again for their 2nd, 3rd, ... donation.
          if (isSessionActive()) {
            navigate('/wallet');
          }
          return;
        }
        if (
          ['NON_PAYMENT', 'LEGACY_PAID', 'PAYMENT_REVIEW'].includes(data.payment_state) ||
          (data.format === 'LEGACY' && !data.has_checkout)
        ) {
          return;
        }
      } catch {
        if (cancelled) return;
        setError('Could not load donation status.');
        return;
      }

      if (attempts.current >= POLL_MAX_ATTEMPTS) {
        setTimedOut(true);
        return;
      }
      timer = setTimeout(poll, POLL_INTERVAL_MS);
    };

    poll();

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [token, navigate, isCancelReturn, paymentObserver]);

  if (error) {
    return (
      <div className="max-w-xl mx-auto p-8">
        <Card>
          <h2 className="font-display text-3xl uppercase text-off-white mb-4">Donation status</h2>
          <p className="font-body text-sm" style={{ color: 'var(--danger-text)' }}>
            {error}
          </p>
          <Link to="/" className="btrl-button inline-block mt-4">
            Back to home
          </Link>
        </Card>
      </div>
    );
  }

  if (!pledge) return <LoadingSpinner />;

  const isFulfilled = pledge.payment_state === 'FULFILLED';
  const isExpired = pledge.payment_state === 'NON_PAYMENT';
  const creditOnly =
    pledge.payment_state === 'PAYMENT_REVIEW' || pledge.payment_state === 'LEGACY_PAID';

  return (
    <div className="max-w-xl mx-auto p-8">
      <Card>
        <h2 className="font-display text-3xl uppercase text-off-white mb-4">Donation status</h2>

        {/* Every state is announced to screen readers; only "fulfilled" drops
            the tinted box for plain text and a check icon (#575 decision 9). */}
        <div className="mb-4" role="status">
          {isFulfilled ? (
            <p
              className="font-data text-sm flex items-start gap-2"
              style={{ color: 'var(--ok-text)' }}
            >
              <CheckIcon className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span>
                Your donation has been fulfilled! Check your email — the link in it unlocks your
                wallet.
              </span>
            </p>
          ) : creditOnly ? (
            <div className="p-3 rounded-sm" style={{ background: 'var(--accent-tint)' }}>
              <p className="font-data text-sm" style={{ color: 'var(--accent-text)' }}>
                Payment received as wallet credit. The original incentives were not fulfilled.
                {pledge.payment_state === 'PAYMENT_REVIEW'
                  ? ' This payment needs admin review.'
                  : ' This was an old-shape donation paid after the transition.'}
              </p>
            </div>
          ) : isExpired ? (
            <div className="p-3 rounded-sm" style={{ background: 'var(--accent-tint)' }}>
              <p className="font-data text-sm" style={{ color: 'var(--accent-text)' }}>
                {pledge.status === 'EXPIRED' ? 'This donation has expired. ' : ''}
                Non-payment confirmed. Any held wallet credit has been released.
              </p>
            </div>
          ) : timedOut ? (
            <div className="p-3 rounded-sm" style={{ background: 'var(--accent-tint)' }}>
              <p className="font-data text-sm" style={{ color: 'var(--accent-text)' }}>
                Payment status is not confirmed. This review stays read-only. Check again later.
              </p>
            </div>
          ) : (
            <div className="p-3 rounded-sm" style={{ background: 'var(--info-tint-strong)' }}>
              <p className="font-data text-sm text-off-white">
                Processing your donation... this review stays read-only until payment is confirmed.
              </p>
            </div>
          )}
        </div>

        <div className="btrl-panel p-4 mb-4">
          <p className="font-data text-sm text-off-white/55 mb-1">Donation total</p>
          <p className="font-display text-3xl text-d-yellow">
            {pledge.format === 'POOLED' ? fmt(pledge.pledge_amount_cents) : '—'}
          </p>
        </div>

        {pledge.format === 'POOLED' && (
          <>
            {/* readOnly: the API returns the plan confirmed at checkout, not
                where the money went, so the target line stays generic (#575). */}
            <PledgeReview plan={pledge.plan} readOnly commentPresent={!!pledge.comment?.trim()} />
            <p className="font-data text-sm mb-2">
              Display name: {pledge.display_name || 'Anonymous'}
            </p>
            <p className="font-body text-sm mb-4">Message: {pledge.comment || '(none)'}</p>
          </>
        )}

        {pledge.format === 'LEGACY' && pledge.items.length > 0 && (
          <div className="mb-4">
            <h3 className="font-data font-bold text-sm text-off-white mb-2 uppercase tracking-wider">
              Items
            </h3>
            <div className="space-y-1">
              {pledge.items.map((item, i) => (
                <div key={i} className="flex justify-between text-sm">
                  <span className="font-data text-off-white">
                    {item.kind === 'REWARD'
                      ? 'Reward'
                      : item.kind === 'POLL_VOTE'
                        ? 'Poll vote'
                        : 'Target donation'}
                  </span>
                  <span className="font-data text-d-yellow">{fmt(item.amount_cents)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex gap-3">
          <Link to="/" className="btrl-button">
            Back to home
          </Link>
          <Link to="/wallet" className="btrl-button btrl-button-outline">
            My wallet
          </Link>
          {!isFulfilled && !creditOnly && draftFlow?.draft && (
            <Link to={draftFlow.draft.path} className="btrl-button btrl-button-outline">
              Resume donation
            </Link>
          )}
        </div>
      </Card>
    </div>
  );
}
