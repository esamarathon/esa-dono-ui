import { useEffect, useRef, useState } from 'react';
import Card from '../Card';
import LoadingSpinner from '../LoadingSpinner';
import ShareLinkButton from '../ShareLinkButton';
import InfoTip from '../InfoTip';
import { GiftIcon } from '../icons';
import { useDraftPledge } from '../../context/DraftPledgeContext';
import { CategoryHeading, ClearControl } from './CategorySwitcher';
import { CardTitle, foldCardClass, foldRowClass, useCardFold, type Fold } from './FoldableCard';
import { rewardTypeDefinition } from '../../lib/rewardTypeDefinitions';
import { claimFieldsFor } from '../../lib/rewardClaimFields';
import {
  rewardLineLabel,
  siblingQuantity,
  stepperMax,
  variantOptionsText,
} from '../../lib/rewardVariants';
import { effectiveStock, sameVariant, sellableUnits, unitKey } from '@dono/shared';
import RewardClaimModal from './RewardClaimModal';
import type { Reward, RewardVariant } from '../../types';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

// Field-carrying rewards stay quantity-1 from this donor UI: they show a plain
// "remove" button in the cart, never the quantity stepper (#50/#78).
const fieldsFor = claimFieldsFor;

type LineKey = string;

export default function RewardList({ eventSlug }: { eventSlug: string }) {
  const {
    rewards,
    loading,
    selections: cart,
    addSelection: addToCart,
    removeSelection: removeFromCart,
    incrementRewardQuantity,
    decrementRewardQuantity,
  } = useDraftPledge();
  const [claiming, setClaiming] = useState<{
    reward: Reward;
    variant: RewardVariant | null;
  } | null>(null);
  const [flashKey, setFlashKey] = useState<LineKey | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Clear a pending flash highlight on unmount: it would otherwise set state
  // after the component is gone.
  useEffect(
    () => () => {
      if (flashTimer.current) clearTimeout(flashTimer.current);
    },
    [],
  );

  // A long category folds its cards, the first one open (#576 decision 5).
  const foldFor = useCardFold('reward', rewards);

  // Draft pledge lines are keyed by (reward, variant): distinct variants are
  // distinct lines and quantities never merge across them (#67).
  const inCart = (rewardId: string, variantId: string | null) =>
    cart.some(
      (i) =>
        i.kind === 'REWARD' && i.target_id === rewardId && sameVariant(i.variant_id, variantId),
    );
  const cartQuantity = (rewardId: string, variantId: string | null) =>
    cart.find(
      (i) =>
        i.kind === 'REWARD' && i.target_id === rewardId && sameVariant(i.variant_id, variantId),
    )?.quantity ?? 1;

  const commitAdd = (
    reward: Reward,
    data: Record<string, string>,
    variant: RewardVariant | null,
  ) => {
    // Never stage past the ceiling: stock, per-donation cap, per-account quota.
    if (stepperMax(reward, variant, siblingQuantity(cart, reward.id, variant?.id)) < 1) return;
    const key = unitKey(reward.id, variant?.id ?? null);
    addToCart({
      kind: 'REWARD',
      target_id: reward.id,
      variant_id: variant?.id ?? null,
      amount_cents: reward.cost_cents,
      label: rewardLineLabel(reward, variant),
      data,
    });
    setFlashKey(key);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashKey((k) => (k === key ? null : k)), 300);
  };

  const handleAddClick = (reward: Reward, variant: RewardVariant | null) => {
    const fields = fieldsFor(reward);
    if (fields.length === 0) {
      commitAdd(reward, {}, variant);
      return;
    }
    setClaiming({ reward, variant });
  };

  /**
   * Clear every reward pick in one action (#518 parity). Each reward line is a
   * fixed price with its own Remove, so this is the one-action form of N
   * removes. The pledge is still a draft: nothing has been charged.
   */
  const clearRewards = () => {
    for (const item of cart.filter((i) => i.kind === 'REWARD')) {
      removeFromCart('REWARD', item.target_id, item.variant_id);
    }
  };

  return (
    // Full column height, so the sticky heading stays to the end of the page
    // beside a longer column.
    <div className="lg:h-full">
      {/* The heading button shows only when there is something to clear (#576 d). */}
      <CategoryHeading
        category="reward"
        actions={
          cart.some((i) => i.kind === 'REWARD') ? (
            <ClearControl onClick={clearRewards}>Clear rewards</ClearControl>
          ) : undefined
        }
      />
      {loading ? (
        <LoadingSpinner />
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {rewards.map((r) => (
            <RewardCard
              key={r.id}
              eventSlug={eventSlug}
              reward={r}
              fold={foldFor(r.id)}
              inCart={(variantId) => inCart(r.id, variantId)}
              cartQuantity={(variantId) => cartQuantity(r.id, variantId)}
              siblings={(variantId) => siblingQuantity(cart, r.id, variantId)}
              flashKey={flashKey}
              onAdd={handleAddClick}
              onRemove={(variant) => removeFromCart('REWARD', r.id, variant?.id ?? null)}
              onIncrement={(variant) => incrementRewardQuantity(r.id, variant?.id ?? null)}
              onDecrement={(variant) => decrementRewardQuantity(r.id, variant?.id ?? null)}
            />
          ))}
          {rewards.length === 0 && (
            <p className="font-body text-sm text-off-white/55">No rewards available.</p>
          )}
        </div>
      )}

      {claiming && (
        <RewardClaimModal
          reward={claiming.reward}
          intro={
            <p className="font-body text-sm text-off-white/55 mb-3">
              {claiming.variant ? `${rewardLineLabel(claiming.reward, claiming.variant)} — ` : null}
              This adds <strong className="text-d-yellow">
                {fmt(claiming.reward.cost_cents)}
              </strong>{' '}
              to your rewards.
            </p>
          }
          submitLabel="Add reward"
          onSubmit={(data) => {
            commitAdd(claiming.reward, data, claiming.variant);
            setClaiming(null);
          }}
          onClose={() => setClaiming(null)}
        />
      )}
    </div>
  );
}

/** A folded card's picture, beside the title that names it. A reward without a
 *  picture, or with one that does not load, gets a neutral gift instead, so all
 *  titles line up. */
function RewardThumbnail({ src }: { src?: string | null }) {
  const [failed, setFailed] = useState(false);
  if (src && !failed)
    return (
      <img
        src={src}
        alt=""
        width={40}
        height={40}
        loading="lazy"
        onError={() => setFailed(true)}
        className="w-10 h-10 shrink-0 object-cover rounded"
      />
    );
  return (
    <span
      aria-hidden="true"
      data-testid="reward-placeholder"
      className="w-10 h-10 shrink-0 flex items-center justify-center rounded"
      style={{ background: 'rgb(var(--text-rgb) / 0.08)', color: 'var(--link)' }}
    >
      <GiftIcon strokeWidth={1.7} className="w-6 h-6" />
    </span>
  );
}

/** One reward card: variant picker when the reward has variant rows (#67). */
function RewardCard({
  eventSlug,
  reward: r,
  fold,
  inCart,
  cartQuantity,
  siblings,
  flashKey,
  onAdd,
  onRemove,
  onIncrement,
  onDecrement,
}: {
  eventSlug: string;
  reward: Reward;
  /** Folded in a long category (#576 decision 5); undefined keeps it always open. */
  fold?: Fold;
  inCart: (variantId: string | null) => boolean;
  cartQuantity: (variantId: string | null) => number;
  /** Units the reward's other variant lines already take from the shared pool. */
  siblings: (variantId: string | null) => number;
  flashKey: LineKey | null;
  onAdd: (reward: Reward, variant: RewardVariant | null) => void;
  onRemove: (variant: RewardVariant | null) => void;
  onIncrement: (variant: RewardVariant | null) => void;
  onDecrement: (variant: RewardVariant | null) => void;
}) {
  // One sellable unit per variant row, or the base unit; the picker selects the
  // unit this card acts on (#67).
  const allUnits = sellableUnits(r);
  const units = allUnits.filter((u) => u.variant?.is_active !== false);
  const variants = units.flatMap((u) => (u.variant ? [u.variant] : []));
  const hasVariants = allUnits.some((u) => u.variant);
  const [selectedId, setSelectedId] = useState<string | null>(variants[0]?.id ?? null);
  const unit = units.find((u) => sameVariant(u.variant?.id, selectedId)) ?? units[0] ?? null;
  // A variant-less reward behaves exactly as before (#67).
  const variant = unit?.variant ?? null;
  const taken = siblings(variant?.id ?? null);
  const soldOut = stepperMax(r, variant, taken) <= 0;
  const unavailable = r.is_active === false || (hasVariants && !variant);
  const left = effectiveStock(r, variant);
  const quantity = cartQuantity(variant?.id ?? null);
  const inCartHere = inCart(variant?.id ?? null);
  const key = unitKey(r.id, variant?.id ?? null);
  const flash = flashKey === key;
  const picture = r.image_url && (
    <img
      src={r.image_url}
      alt={r.title}
      loading="lazy"
      className="w-full h-40 object-cover rounded-sm mb-3"
    />
  );

  return (
    <Card className={`${foldCardClass(fold)} ${soldOut || unavailable ? 'opacity-50' : ''}`}>
      {!fold && picture}
      <div className={`flex justify-between items-start gap-4 ${foldRowClass(fold)}`}>
        <CardTitle
          title={r.title}
          picked={inCartHere}
          thumbnail={<RewardThumbnail key={r.image_url} src={r.image_url} />}
          fold={fold}
          meta={
            <>
              {fmt(r.cost_cents)}
              {left === 0 ? ' · none left' : ''}
            </>
          }
        />
        {(!fold || fold.open) && (
          <p className="font-display text-2xl text-d-yellow">{fmt(r.cost_cents)}</p>
        )}
      </div>
      {(!fold || fold.open) && (
        <>
          {/* Below the title, so opening a card never moves its title away. */}
          {fold && picture && <div className="mt-3">{picture}</div>}
          {r.description && (
            <p className="font-body text-sm text-off-white/55 mt-1">{r.description}</p>
          )}
          {r.is_active === false && (
            <span
              className="inline-block font-mono text-sm tracking-wider uppercase px-2 py-0.5 rounded-sm mt-2"
              style={{ background: 'var(--danger-tint)', color: 'var(--danger-text)' }}
            >
              No longer available
            </span>
          )}
          {hasVariants && (
            <div className="mt-2">
              <label className="font-body text-sm text-off-white/55 block mb-1">
                Choose an option
                <select
                  aria-label={`${r.title} option`}
                  className="w-full px-3 py-2 text-sm mt-1"
                  value={variant?.id ?? ''}
                  onChange={(e) => setSelectedId(e.target.value)}
                >
                  {variants.map((v) => (
                    <option key={v.id} value={v.id}>
                      {variantOptionsText(v.options)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 mt-2">
            <div>
              <span
                className="inline-block font-mono text-sm tracking-wider uppercase px-2 py-0.5 rounded-sm"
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
              {left !== Infinity && (
                <span className="font-mono text-sm text-off-white/55 ml-2">{left} left</span>
              )}
            </div>
            <div className="flex items-center gap-2 ml-auto">
              <ShareLinkButton
                path={`/donate/${eventSlug}?reward=${r.id}${
                  variant ? `&variant=${encodeURIComponent(variant.options_key)}` : ''
                }`}
                label="Copy a link that starts a donation with this reward selected"
              />
              {inCartHere ? (
                fieldsFor(r).length === 0 ? (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => onDecrement(variant)}
                      aria-label="Decrease quantity"
                      className="btrl-button btrl-button-outline text-sm w-8"
                    >
                      -
                    </button>
                    <span className="font-data text-off-white w-4 text-center">{quantity}</span>
                    <button
                      onClick={() => onIncrement(variant)}
                      disabled={quantity >= stepperMax(r, variant, taken)}
                      aria-label="Increase quantity"
                      className={`btrl-button btrl-button-outline text-sm w-8 ${flash ? 'animate-add-flash' : ''}`}
                    >
                      +
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => onRemove(variant)}
                    className={`btrl-button btrl-button-purple text-sm min-w-[88px] ${flash ? 'animate-add-flash' : ''}`}
                  >
                    Remove
                  </button>
                )
              ) : (
                <button
                  onClick={() => onAdd(r, variant)}
                  disabled={soldOut || unavailable}
                  className={`btrl-button btrl-button-outline text-sm min-w-[88px] ${flash ? 'animate-add-flash' : ''}`}
                >
                  {soldOut ? 'Sold out' : 'Add'}
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </Card>
  );
}
