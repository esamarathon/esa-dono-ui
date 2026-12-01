import { useTheme } from '../context/ThemeContext';
import { useFeatureFlags } from '../context/FeatureFlagsContext';
import type { SeasonPref } from '../lib/season';

const SEASON_OPTIONS: ReadonlyArray<{ value: SeasonPref; label: string }> = [
  { value: 'auto', label: 'auto' },
  { value: 'off', label: 'off' },
  { value: 'winter', label: 'winter' },
  { value: 'summer', label: 'summer' },
];

/**
 * Seasonal theme selector (#324): the user-level opt-out and override. Renders
 * nothing while the site-wide `seasonal-themes` flag is disabled — that flag
 * is the admin-level switch and outranks every preference here.
 */
export default function SeasonSelect() {
  const { flags } = useFeatureFlags();
  const { seasonPref, setSeasonPref, season } = useTheme();
  if (!flags['seasonal-themes']) return null;
  return (
    <label
      className="flex items-center gap-2 font-mono text-xs uppercase tracking-widest text-off-white/55"
      title={season ? `active season: ${season}` : 'no seasonal theme active'}
    >
      <span className="shrink-0">season</span>
      <select
        aria-label="seasonal theme"
        value={seasonPref}
        onChange={(e) => setSeasonPref(e.target.value as SeasonPref)}
        className="font-mono text-xs uppercase tracking-widest px-2 py-1 rounded-sm"
      >
        {SEASON_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
