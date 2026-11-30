import { useTheme } from '../context/ThemeContext';
import type { ThemeMode } from '../lib/theme';

const MODE_OPTIONS: ReadonlyArray<{ value: ThemeMode; label: string }> = [
  { value: 'system', label: 'system' },
  { value: 'light', label: 'light' },
  { value: 'dark', label: 'dark' },
];

/** Compact light/dark mode selector: donor navbar and staff sidebar. The
 *  variant choice (default/seasonal/colourblind) is its own control (#330). */
export default function ThemeSelect() {
  const { mode, setMode } = useTheme();
  return (
    <label className="flex items-center gap-2 font-mono text-xs uppercase tracking-widest text-off-white/55">
      <span className="shrink-0">mode</span>
      <select
        aria-label="color mode"
        value={mode}
        onChange={(e) => setMode(e.target.value as ThemeMode)}
        className="font-mono text-xs uppercase tracking-widest px-2 py-1 rounded-sm"
      >
        {MODE_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
