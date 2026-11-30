import { useTheme } from '../context/ThemeContext';
import { useFeatureFlags } from '../context/FeatureFlagsContext';
import type { ThemeVariant } from '../lib/themeVariant';

const VARIANT_OPTIONS: ReadonlyArray<{ value: ThemeVariant; label: string }> = [
  { value: 'default', label: 'default' },
  { value: 'seasonal', label: 'seasonal' },
  { value: 'colorblind', label: 'colorblind' },
];

/**
 * The user's theme variant choice (#330): default, seasonal or colorblind.
 * `seasonal` is disabled while the site-wide `seasonal-themes` flag is off —
 * the flag is the admin-level switch and outranks the preference — and
 * resolves to the default variant in that state.
 */
export default function ThemeVariantSelect() {
  const { flags } = useFeatureFlags();
  const { variant, setVariant, season } = useTheme();
  const seasonalEnabled = flags['seasonal-themes'];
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
          <option
            key={o.value}
            value={o.value}
            disabled={o.value === 'seasonal' && !seasonalEnabled}
          >
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
