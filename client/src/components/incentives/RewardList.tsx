import { useEffect, useRef, useState } from 'react';
import Card from '../Card';
import LoadingSpinner from '../LoadingSpinner';
import ShareLinkButton from '../ShareLinkButton';
import InfoTip from '../InfoTip';
import { useDraftPledge } from '../../context/DraftPledgeContext';
import { rewardTypeDefinition } from '../../lib/rewardTypeDefinitions';
import { claimFieldsFor } from '../../lib/rewardClaimFields';
import RewardClaimModal from './RewardClaimModal';
import type { Reward } from '../../types';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

// Field-carrying rewards stay quantity-1 from this donor UI: they show a plain
// "remove" button in the cart, never the quantity stepper (#50/#78).
const fieldsFor = claimFieldsFor;

export default function RewardList() {
  const {
    rewards,
    loading,
    selections: cart,
    addSelection: addToCart,
    removeSelection: removeFromCart,
    incrementRewardQuantity,
    decrementRewardQuantity,
  } = useDraftPledge();
  const [claiming, setClaiming] = useState<Reward | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Clear a pending flash highlight on unmount: it would otherwise set state
  // after the component is gone.
  useEffect(
    () => () => {
      if (flashTimer.current) clearTimeout(flashTimer.current);
    },
    [],
  );

  if (loading) return <LoadingSpinner />;

  const inCart = (id: string) => cart.some((i) => i.kind === 'REWARD' && i.target_id === id);
  const cartQuantity = (id: string) =>
    cart.find((i) => i.kind === 'REWARD' && i.target_id === id)?.quantity ?? 1;

  const commitAdd = (reward: Reward, data: Record<string, string>) => {
    addToCart({
      kind: 'REWARD',
      target_id: reward.id,
      amount_cents: reward.cost_cents,
      label: reward.title,
      data,
    });
    setFlashId(reward.id);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashId((id) => (id === reward.id ? null : id)), 300);
  };

  const handleAddClick = (reward: Reward) => {
    const fields = fieldsFor(reward);
    if (fields.length === 0) {
      commitAdd(reward, {});
      return;
    }
    setClaiming(reward);
  };

  return (
    <div>
      <h2 className="font-display text-3xl uppercase text-off-white mb-2">Rewards</h2>
      <p className="font-body text-sm text-off-white/55 mb-6">
        Choose rewards from your reward Pool. Each reward costs a fixed amount.
      </p>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {rewards.map((r) => {
          const soldOut = r.quantity_total !== null && r.quantity_claimed >= r.quantity_total;
          const unavailable = r.is_active === false;
          return (
            <Card key={r.id} className={soldOut || unavailable ? 'opacity-50' : ''}>
              {r.image_url && (
                <img
                  src={r.image_url}
                  alt={r.title}
                  loading="lazy"
                  className="w-full h-40 object-cover rounded-sm mb-3"
                />
              )}
              <div className="flex justify-between items-start">
                <div className="flex-1">
                  <h3 className="font-data font-bold text-lg text-off-white">{r.title}</h3>
                  {r.description && (
                    <p className="font-body text-sm text-off-white/55 mt-1">{r.description}</p>
                  )}
                  {unavailable && (
                    <span
                      className="inline-block font-mono text-sm tracking-wider uppercase px-2 py-0.5 rounded-sm mt-2"
                      style={{ background: 'var(--danger-tint)', color: 'var(--danger-text)' }}
                    >
                      No longer available
                    </span>
                  )}
                  <span
                    className="inline-block font-mono text-sm tracking-wider uppercase px-2 py-0.5 rounded-sm mt-2"
                    style={{ background: 'var(--info-tint-strong)', color: 'var(--text)' }}
                  >
                    {r.type}
                  </span>
                  {rewardTypeDefinition(r.type) && (
                    <span className="inline-flex align-middle ml-1">
                      <InfoTip
                        text={rewardTypeDefinition(r.type)!}
                        link={{ href: '/help#reward-types', label: 'More in Help' }}
                      />
                    </span>
                  )}
                  {r.quantity_total !== null && (
                    <span className="font-mono text-sm text-off-white/55 ml-2">
                      {r.quantity_total - r.quantity_claimed} left
                    </span>
                  )}
                </div>
                <div className="text-right ml-4">
                  <p className="font-display text-2xl text-d-yellow">{fmt(r.cost_cents)}</p>
                  <div className="flex items-center justify-end gap-2 mt-2">
                    <ShareLinkButton
                      path={`/rewards?reward=${r.id}`}
                      label="Copy a link that starts a donation with this reward selected"
                    />
                    {inCart(r.id) ? (
                      fieldsFor(r).length === 0 ? (
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => decrementRewardQuantity(r.id)}
                            aria-label="Decrease quantity"
                            className="btrl-button btrl-button-outline text-sm w-8"
                          >
                            -
                          </button>
                          <span className="font-data text-off-white w-4 text-center">
                            {cartQuantity(r.id)}
                          </span>
                          <button
                            onClick={() => incrementRewardQuantity(r.id)}
                            disabled={
                              r.quantity_total !== null &&
                              cartQuantity(r.id) >= r.quantity_total - r.quantity_claimed
                            }
                            aria-label="Increase quantity"
                            className={`btrl-button text-sm w-8 ${flashId === r.id ? 'animate-add-flash' : ''}`}
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => removeFromCart('REWARD', r.id)}
                          className={`btrl-button btrl-button-outline text-sm ${flashId === r.id ? 'animate-add-flash' : ''}`}
                        >
                          Remove
                        </button>
                      )
                    ) : (
                      <button
                        onClick={() => handleAddClick(r)}
                        disabled={soldOut || unavailable}
                        className="btrl-button text-sm"
                      >
                        {soldOut ? 'Sold out' : 'Add'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </Card>
          );
        })}
        {rewards.length === 0 && (
          <p className="font-body text-sm text-off-white/55 col-span-2">No rewards available.</p>
        )}
      </div>

      {claiming && (
        <RewardClaimModal
          reward={claiming}
          intro={
            <p className="font-body text-sm text-off-white/55 mb-3">
              This will use your reward Pool for{' '}
              <strong className="text-d-yellow">{fmt(claiming.cost_cents)}</strong>.
            </p>
          }
          submitLabel="Add reward"
          onSubmit={(data) => {
            commitAdd(claiming, data);
            setClaiming(null);
          }}
          onClose={() => setClaiming(null)}
        />
      )}
    </div>
  );
}
