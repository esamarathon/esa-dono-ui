import { useId, type ReactNode } from 'react';
import { InfoIcon } from './icons';

interface InfoTipProps {
  text: string;
  /** Link appended to the tooltip, e.g. "More in Help" (#81). */
  link?: { href: string; label: string };
  /** Open below the icon, where something above would cover the tooltip. */
  below?: boolean;
  /** What the tooltip explains, in place of the icon. The tooltip then opens
   *  from its left edge and describes it, so the content itself is still read. */
  children?: ReactNode;
}

/**
 * Inline "info" affordance that reveals an explanatory tooltip on hover or
 * keyboard focus. Purely presentational — the tooltip text (including any
 * link label) is also exposed via aria-label for screen readers. Positioned
 * above the icon (or `below` it) and centered. The tooltip is `pointer-events-none` while
 * hidden so an invisible box never traps a click on what sits behind it; a
 * link-bearing tooltip regains pointer events on hover/focus, so the link
 * stays clickable and the aria-label keeps matching the visible tooltip text.
 * The gap to the icon is padding, not margin: the pointer crosses it without
 * leaving the tooltip.
 */
export default function InfoTip({ text, link, below = false, children }: InfoTipProps) {
  const tooltipId = useId();
  const label = link ? `${text} ${link.label}` : text;
  return (
    <span
      className={`group relative cursor-help ${children ? 'block' : 'inline-flex align-middle'}`}
      tabIndex={0}
      {...(children ? { role: 'group', 'aria-describedby': tooltipId } : { 'aria-label': label })}
    >
      {children ?? (
        <InfoIcon className="h-3.5 w-3.5 text-off-white/40 transition-colors group-hover:text-off-white/80" />
      )}
      <span
        id={tooltipId}
        role="tooltip"
        className={`${
          link ? 'group-hover:pointer-events-auto group-focus-within:pointer-events-auto ' : ''
        }${
          // In a phone's heading row the centred box would reach past the screen edge.
          below ? 'top-full pt-1.5 max-lg:-translate-x-[40%]' : 'bottom-full pb-1.5'
        } ${
          // Narrower on phones: the Feedback button floats at the same height.
          children ? 'left-0 w-48 lg:w-56' : 'left-1/2 w-56 -translate-x-1/2'
        } pointer-events-none absolute z-20 opacity-0 transition-opacity duration-100 group-hover:opacity-100 group-focus-within:opacity-100`}
      >
        <span
          className="block rounded-sm border p-2.5 text-left font-body text-sm leading-snug shadow-lg"
          style={{
            background: 'var(--surface-raised)',
            borderColor: 'var(--border)',
            color: 'var(--text)',
          }}
        >
          {text}
          {link && (
            <>
              {' '}
              <a href={link.href} className="underline text-off-white">
                {link.label}
              </a>
            </>
          )}
        </span>
      </span>
    </span>
  );
}
