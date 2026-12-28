/** "− 1 +", as wide as the Add button it takes the place of. */
export default function QuantityStepper({
  title,
  quantity,
  max,
  onDecrease,
  onIncrease,
}: {
  title: string;
  quantity: number;
  max: number;
  onDecrease: () => void;
  onIncrease: () => void;
}) {
  const button = 'btrl-button btrl-button-outline w-[34px] h-11 px-0 text-sm';
  return (
    <div className="flex items-center justify-between w-[92px]">
      <button
        type="button"
        aria-label={`Decrease quantity of ${title}`}
        className={button}
        onClick={onDecrease}
      >
        −
      </button>
      <span className="font-data font-bold text-sm tabular-nums">{quantity}</span>
      <button
        type="button"
        aria-label={`Increase quantity of ${title}`}
        className={button}
        disabled={quantity >= max}
        onClick={onIncrease}
      >
        +
      </button>
    </div>
  );
}
