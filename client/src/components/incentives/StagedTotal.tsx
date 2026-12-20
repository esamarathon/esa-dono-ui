import { fmt } from '../../utils/money';

/**
 * A poll option's or target's total, shown as "$old → $new" while the donor has
 * an amount pending for it (#507), so the donor sees exactly what their
 * entered amount adds. `projected` excludes auto top-ups (review shows them),
 * matching the bar preview.
 * The new total comes last, so in a right-aligned column it lines up with the
 * other rows' totals; digits are tabular for the same reason.
 */
export default function StagedTotal({
  current,
  projected,
  className = '',
}: {
  current: number;
  projected?: number;
  className?: string;
}) {
  if (projected === undefined || projected <= current) {
    return <span className={`tabular-nums ${className}`}>{fmt(current)}</span>;
  }
  return (
    <span
      className={`inline-flex items-baseline gap-1 tabular-nums ${className}`}
      data-testid="staged-total"
    >
      <span>{fmt(current)}</span>
      <span aria-hidden="true">→</span>
      <span className="sr-only">with your donation becomes</span>
      <span className="font-bold" style={{ color: 'var(--text)' }}>
        {fmt(projected)}
      </span>
    </span>
  );
}
