import { MIN_SPEND_CENTS } from '../config';

/**
 * What one press of Add puts into a target: all that is left of the target
 * budget, or what the target still needs when that is less. Null when the budget
 * left is below the minimum.
 */
export function targetAddCents(
  target: { current_cents: number; target_cents: number },
  leftCents: number,
): number | null {
  if (leftCents < MIN_SPEND_CENTS) return null;
  return Math.max(MIN_SPEND_CENTS, Math.min(leftCents, target.target_cents - target.current_cents));
}
