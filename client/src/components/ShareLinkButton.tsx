import { useEffect, useRef, useState } from 'react';
import { ShareIcon } from './icons';

/**
 * Copies a shareable permalink to the clipboard. Shows a brief "Copied!"
 * confirmation so the runner gets feedback without a toast system. The tooltip
 * describes what the link does in its own context (#80 D3); the aria-label
 * matches it exactly.
 *
 * The confirmation reset is a pending timer owned by this component: it must
 * not outlive it. A timer surviving unmount fires `setCopied` after teardown
 * ("window is not defined" in the test run, #540), so it is cleared on unmount
 * and on every repeat copy.
 */
export default function ShareLinkButton({
  path,
  label,
  beside = false,
}: {
  path: string;
  label: string;
  /** Beside a title: a larger icon, with "Copied!" under it so the title does not move. */
  beside?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (resetTimer.current !== null) clearTimeout(resetTimer.current);
    },
    [],
  );

  const handleCopy = async () => {
    const url = `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      if (resetTimer.current !== null) clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => {
        setCopied(false);
        resetTimer.current = null;
      }, 1500);
    } catch {
      // Clipboard unavailable (e.g. insecure context) — do nothing.
    }
  };

  if (beside)
    return (
      <span className="relative shrink-0">
        <button
          type="button"
          onClick={handleCopy}
          className="flex h-11 w-11 items-center justify-center"
          style={{ color: 'var(--link)' }}
          title={label}
          aria-label={label}
        >
          <ShareIcon className="h-5 w-5" />
        </button>
        <span aria-live="polite">
          {copied && (
            <span
              className="pointer-events-none absolute left-1/2 top-full z-20 -mt-1 -translate-x-1/2 rounded-sm border px-2 py-0.5 font-data text-sm shadow-lg"
              style={{ background: 'var(--surface-raised)', borderColor: 'var(--border-strong)' }}
            >
              Copied!
            </span>
          )}
        </span>
      </span>
    );
  return (
    <button
      onClick={handleCopy}
      className="p-1 text-gray-400 hover:bg-gray-700 hover:text-off-white transition-colors rounded flex items-center gap-1 cursor-pointer"
      title={label}
      aria-label={label}
    >
      <ShareIcon className="w-4 h-4" />
      {copied && <span className="text-sm">Copied!</span>}
    </button>
  );
}
