import { useTheme } from '../context/ThemeContext';
import type { ThemeVariant } from '../lib/themeVariant';

const VARIANT_OPTIONS: ReadonlyArray<{ value: ThemeVariant; label: string }> = [
  { value: 'default', label: 'default' },
  { value: 'seasonal', label: 'seasonal' },
  { value: 'colorblind', label: 'colorblind' },
];

/**
 * The user's theme variant choice (#330): default, seasonal or colorblind.
 * `seasonal` follows the calendar unless an Event theme overrides it (#402);
 * `colorblind` never takes a seasonal swap. The Event theme applies to the
 * `default` variant too (#402).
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
