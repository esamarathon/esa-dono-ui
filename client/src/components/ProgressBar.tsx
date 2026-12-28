import { useEffect, useRef, useState, type ReactNode } from 'react';

export interface ProgressBarProps {
  value: number;
  max: number;
  label?: ReactNode;
  animateOnChange?: boolean;
  /**
   * Donation-impact preview (#52): the percentage (0-100) the bar would
   * reach if the donor's currently pending cart amount for this poll
   * option/target were included. Callers compute this themselves since the
   * math differs (a poll option's denominator is the projected leading
   * option, #507; a target's target does not move). Rendered as a
   * translucent/glow segment layered on top of the existing fill, from the
   * current fill out to this value. Ignored when at or below the current fill
   * percentage.
   */
  previewPct?: number;
  /**
   * Draw the track as an inset, shadowed trough (#507), so the unfilled
   * remainder reads as part of a full-width bar. Opt-in: target and pool bars
   * keep the flat track.
   */
  shadowedTrack?: boolean;
  /**
   * Override the fill colour. The donate page's meters use `--danger-text` for
   * a pool whose selections exceed the donation; the default is the accent
   * gradient.
   */
  fillColor?: string;
  /**
   * Glow the inside of an empty gauge (#517), so a pool with nothing allocated
   * reads as an opportunity instead of as a plain empty track: the light is
   * only at the trough's edge, never a halo around the bar or a wash across
   * its middle (#529). It pulses twice and then holds steady
   * (`animate-pool-glow`) and stays static under `prefers-reduced-motion`, like
   * the other gauges' animations.
   */
  emptyGlow?: boolean;
  /** The thin bar of an incentive row and its dialog. */
  slim?: boolean;
  /** Extra classes for the root element, for spacing at the call site. */
  className?: string;
}

export default function ProgressBar({
  value,
  max,
  label,
  animateOnChange = true,
  previewPct,
  shadowedTrack = false,
  fillColor,
  emptyGlow = false,
  slim = false,
  className,
}: ProgressBarProps) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  const clampedPreviewPct =
    previewPct !== undefined ? Math.min(100, Math.max(0, previewPct)) : undefined;
  const showPreview = clampedPreviewPct !== undefined && clampedPreviewPct > pct;

  const [animating, setAnimating] = useState(false);
  const [gainText, setGainText] = useState<string | null>(null);
  const prevValueRef = useRef<number | null>(null);

  useEffect(() => {
    if (prevValueRef.current === null) {
      prevValueRef.current = value;
      return;
    }

    if (animateOnChange && value > prevValueRef.current) {
      const diff = value - prevValueRef.current;
      setGainText(`+$${(diff / 100).toFixed(0)}`);
      setAnimating(true);

      const timer = setTimeout(() => {
        setAnimating(false);
      }, 1200);

      prevValueRef.current = value;
      return () => clearTimeout(timer);
    }

    prevValueRef.current = value;
  }, [value, animateOnChange]);

  return (
    <div className={`relative${className ? ` ${className}` : ''}`}>
      {label && (
        <div className="flex justify-between font-data text-sm text-off-white/55 mb-1">{label}</div>
      )}

      {/* Progress Track */}
      <div
        className={`relative ${slim ? 'h-2.5' : 'h-4'} rounded-sm overflow-visible ${
          // A status colour and the empty glow stand out by themselves.
          fillColor || emptyGlow ? '' : 'outline outline-1 outline-[var(--bar-edge)]'
        }`}
        style={
          shadowedTrack
            ? { background: 'var(--trough-bg)', boxShadow: 'var(--trough-shadow)' }
            : { background: 'var(--well)' }
        }
        data-testid="progress-track"
      >
        {/* Empty-pool glow (#517): a lit edge inside the trough with a faint
            fill and the middle kept dark, so an empty bar can never read as a
            filled one (#529). Rendered first/underneath so a fill covers it up
            to the current pct — the glow is the empty remainder. */}
        {emptyGlow && (
          <div
            className="absolute inset-0 rounded-sm animate-pool-glow"
            style={{
              background: 'rgb(var(--glow-empty) / 0.06)',
              boxShadow:
                'inset 0 0 0 1.5px rgb(var(--glow-empty) / 0.8), inset 0 0 6px rgb(var(--glow-empty) / 0.45)',
            }}
            data-testid="progress-glow"
          />
        )}
        {/* Donation-impact preview overlay (#52) — rendered first/underneath
            so the solid fill below covers it up to the current pct, leaving
            only the [pct, previewPct] range visible as a translucent glow. */}
        {showPreview && (
          <div
            className={`absolute top-0 left-0 h-full rounded-sm transition-all duration-300 ease-out ${
              shadowedTrack ? 'animate-preview-pulse-strong' : 'animate-preview-pulse'
            }`}
            style={{
              width: `${clampedPreviewPct}%`,
              background: 'var(--grad)',
              // Over a shadowed trough the default preview washes out (#507):
              // stronger, with an accent edge so the projected end reads.
              opacity: shadowedTrack ? 0.7 : 0.35,
              boxShadow: shadowedTrack
                ? 'inset 0 0 0 1px rgb(var(--accent-rgb) / 0.9), 0 0 10px rgb(var(--accent-rgb) / 0.55)'
                : '0 0 10px rgb(var(--accent-rgb) / 0.55)',
            }}
            data-testid="progress-preview"
          />
        )}

        {/* Fill Gauge */}
        <div
          className="h-full rounded-sm transition-all duration-700 ease-out overflow-hidden"
          style={{
            width: `${pct}%`,
            background: fillColor ?? 'var(--grad)',
            boxShadow: animating
              ? '0 0 12px rgb(var(--accent-rgb) / 0.6)'
              : fillColor
                ? undefined
                : 'inset -1px 0 var(--bar-edge)',
          }}
          data-testid="progress-fill"
        />

        {/* Coin & Plus Animation popup on fill head */}
        {animating && (
          <div
            className="absolute top-0 flex items-center gap-1 pointer-events-none z-10"
            style={{
              left: `${Math.max(2, Math.min(96, pct))}%`,
              transform: 'translateX(-50%)',
            }}
            data-testid="progress-animation"
          >
            {/* Spinning Coin */}
            <span
              className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-yellow text-dark-gray font-mono font-bold text-sm shadow-md animate-coin-bounce select-none border border-d-yellow"
              title="Coin"
            >
              🪙
            </span>

            {/* Plus Gain Label */}
            <span className="font-data font-bold text-sm text-yellow text-shadow animate-plus-float select-none whitespace-nowrap">
              {gainText || '+'}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
