import type { ReactNode } from 'react';
import { ChevronRightIcon } from '../icons';

/**
 * One incentive in the quick view: a closed row that opens the incentive's
 * dialog wherever it is pressed. The title is the control and its pressable
 * area covers the row; `aside` (Add, a stepper, Remove) stands above that area.
 * A picked row has a gold edge and never changes its height.
 */
export default function IncentiveRow({
  id,
  title,
  picked,
  muted,
  thumbnail,
  children,
  aside,
  chevron = 'middle',
  onOpen,
}: {
  id?: string;
  title: string;
  picked: boolean;
  /** Sold out, closed or complete: dimmed, but it still opens. */
  muted?: boolean;
  thumbnail?: ReactNode;
  /** What stands under the title. */
  children: ReactNode;
  aside?: ReactNode;
  /** `top` leaves the row's lower part to the children (targets, polls). */
  chevron?: 'middle' | 'top';
  onOpen: () => void;
}) {
  return (
    <div
      id={id}
      data-testid="incentive-row"
      className={`btrl-panel relative flex gap-3 px-4 py-3 ${
        chevron === 'middle' ? 'items-center' : 'items-start'
      } ${muted ? 'opacity-50' : ''}`}
      style={{ borderColor: picked ? 'var(--accent)' : undefined }}
    >
      {thumbnail}
      <div className="flex-1 min-w-0">
        <h3 className={chevron === 'top' ? 'pr-8' : ''}>
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={onOpen}
            // Every button lifts on hover: a transform here would make the
            // title the box its row-wide pressable area is placed in. That area
            // lies above the progress bars, which would take the press.
            className="block w-full text-left font-data font-bold text-lg leading-tight text-off-white tracking-normal hover:!transform-none after:absolute after:inset-0 after:z-[1] after:rounded-md focus-visible:!outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-[var(--link)]"
          >
            {title}
          </button>
        </h3>
        {children}
      </div>
      {aside && <div className="relative z-[1] shrink-0">{aside}</div>}
      <ChevronRightIcon
        aria-hidden="true"
        strokeWidth={2.5}
        className={`w-5 h-5 shrink-0 ${chevron === 'top' ? 'absolute top-3.5 right-3' : '-mr-1'} ${
          // Three narrow columns: the title needs the room beside a button.
          aside ? 'lg:max-xl:hidden' : ''
        }`}
        style={{ color: 'var(--link)' }}
      />
    </div>
  );
}

/** "✓ You: …": what the donor put into this incentive. The amount always shows;
 *  a long name is cut short. */
export function YouLine({
  name,
  amount,
  className = '',
}: {
  name?: string;
  amount: string;
  className?: string;
}) {
  return (
    <span
      className={`flex min-w-0 gap-1 font-data font-bold text-sm tabular-nums whitespace-nowrap text-d-yellow ${className}`}
    >
      <span aria-hidden="true">✓</span>
      <span>You:</span>
      {name && <span className="truncate">{name}</span>}
      <span>{amount}</span>
    </span>
  );
}
