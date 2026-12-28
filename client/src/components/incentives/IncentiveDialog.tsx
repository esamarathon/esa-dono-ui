import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { PoolCategory } from '@dono/shared';
import ProgressBar from '../ProgressBar';
import ShareLinkButton from '../ShareLinkButton';
import { useCategoryUsage } from './CategorySwitcher';
import { CATEGORY_DISPLAY } from '../../lib/categoryWords';
import { fmt } from '../../utils/money';

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';

/**
 * The dialog of one incentive: a centred dialog, a full-height sheet on phones.
 * The footer stays in place and carries the category's own budget line and Done.
 * Everything inside saves at once, so every way to close it is the same.
 */
export default function IncentiveDialog({
  category,
  title,
  share,
  onClose,
  children,
}: {
  category: PoolCategory;
  title: string;
  /** The incentive's own link, copied by the icon beside the title. */
  share?: { path: string; label: string };
  onClose: () => void;
  children: ReactNode;
}) {
  const { used, amount, over } = useCategoryUsage(category);
  const titleId = useId();
  const panel = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handler = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  // The focus moves in, and back to the row that opened the dialog.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.focus({ preventScroll: true });
    return () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  /** Tab stays inside: the page behind is covered. */
  const keepFocus = (e: KeyboardEvent) => {
    if (e.key !== 'Tab') return;
    const fields = panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE);
    if (!fields?.length) return;
    const first = fields[0]!;
    const last = fields[fields.length - 1]!;
    const at = document.activeElement;
    if (e.shiftKey && (at === first || at === panel.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && at === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      data-feedback-overlay
      className="incentive-dialog fixed inset-0 z-50 flex items-center justify-center bg-black/70 sm:p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={keepFocus}
        className="flex flex-col w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-[560px] sm:rounded-md sm:border outline-none overflow-hidden"
        style={{ background: 'var(--surface-raised)', borderColor: 'var(--border-strong)' }}
      >
        <div className="flex items-start justify-between gap-1 px-4 pt-4 sm:px-6 sm:pt-5">
          <div className="flex min-w-0 items-start">
            <h2 id={titleId} className="min-w-0 break-words font-display text-3xl leading-tight">
              {title}
            </h2>
            {share && (
              <div className="-mt-1 shrink-0">
                <ShareLinkButton {...share} beside />
              </div>
            )}
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="shrink-0 w-11 h-11 -mt-1 -mr-3 text-2xl leading-none text-off-white"
          >
            &times;
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pt-1 pb-6 sm:px-6">
          {children}
        </div>
        <div
          className="flex items-center gap-5 border-t px-4 pt-3 sm:px-6"
          style={{
            background: 'var(--fill-faint)',
            borderColor: 'var(--border-strong)',
            paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
          }}
        >
          <div className="flex-1 min-w-0" data-testid="dialog-budget">
            <p
              aria-live="polite"
              className="font-data font-bold text-sm tabular-nums"
              style={{ color: over ? 'var(--danger-text)' : undefined }}
            >
              {CATEGORY_DISPLAY[category]}:{' '}
              {over
                ? `${fmt(used - amount)} over your ${fmt(amount)}`
                : `${fmt(amount - used)} of ${fmt(amount)} left`}
            </p>
            <ProgressBar
              slim
              className="mt-1.5"
              value={used}
              max={amount}
              animateOnChange={false}
              fillColor={over ? 'var(--danger-text)' : undefined}
            />
          </div>
          <button
            type="button"
            className="btrl-button btrl-button-purple shrink-0 h-12 w-[120px]"
            onClick={onClose}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

/** "No longer available" on a closed incentive. */
export function UnavailableChip() {
  return (
    <span
      className="inline-block font-mono text-sm tracking-wider uppercase px-2 py-0.5 rounded-sm mb-3"
      style={{ background: 'var(--danger-tint)', color: 'var(--danger-text)' }}
    >
      No longer available
    </span>
  );
}
