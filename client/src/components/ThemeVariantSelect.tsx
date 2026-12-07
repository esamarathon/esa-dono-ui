import { useTheme } from '../context/ThemeContext';
import type { ThemeVariant } from '../lib/themeVariant';

const VARIANT_OPTIONS: ReadonlyArray<{ value: ThemeVariant; label: string }> = [
  { value: 'seasonal', label: 'seasonal' },
  { value: 'default', label: 'standard' },
  { value: 'colorblind', label: 'colorblind' },
];

/**
 * The user's theme variant choice (#330), shown as `seasonal` (the default
 * choice), `standard` and `colorblind`. `seasonal` follows the calendar unless
 * an Event theme overrides it (#402); `standard` (the `default` variant) takes
 * the Event theme but never the calendar; `colorblind` never takes a seasonal
 * swap and paints the kit's `colour-blind-mode` palette.
 */
export default function ThemeVariantSelect() {
  const { variant, setVariant, season } = useTheme();
  const title =
    variant === 'seasonal'
      ? season
        ? `active season: ${season}`
        : 'no seasonal theme active right now'
      : undefined;
  return (
    <label
      className="flex items-center gap-2 font-mono text-xs uppercase tracking-widest text-off-white/55"
      title={title}
    >
      <span className="shrink-0">theme</span>
      <select
        aria-label="theme variant"
        value={variant}
        onChange={(e) => setVariant(e.target.value as ThemeVariant)}
        className="font-mono text-xs uppercase tracking-widest px-2 py-1 rounded-sm"
      >
        {VARIANT_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
