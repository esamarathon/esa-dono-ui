import {
  optionsKey,
  optionsTextWithNames,
  usableOptionSets,
  type OptionSetDraft,
  type VariantRow,
} from '../lib/rewardVariants';

function cartesian(sets: { name: string; values: string[] }[]): Record<string, string>[] {
  return sets.reduce<Record<string, string>[]>(
    (acc, set) =>
      acc.flatMap((base) => set.values.map((value) => ({ ...base, [set.name]: value }))),
    [{}],
  );
}

/**
 * The staff variant section (#67): option sets generate cartesian rows; each
 * row has its own stock sub-cap and an active switch. Rows with `id` correct in
 * place (label corrections reach existing claims); removing a row with claims
 * is rejected by the server (409) — deactivate it instead.
 */
export default function RewardVariantsEditor({
  optionSets,
  setOptionSets,
  rows,
  setRows,
}: {
  optionSets: OptionSetDraft[];
  setOptionSets: (next: OptionSetDraft[]) => void;
  rows: VariantRow[];
  setRows: (next: VariantRow[]) => void;
}) {
  const generate = () => {
    const sets = usableOptionSets(optionSets);
    if (!sets.length) return;
    const existing = new Set(rows.map((r) => optionsKey(r.options)));
    const additions = cartesian(sets)
      .filter((options) => !existing.has(optionsKey(options)))
      .map((options) => ({ options, quantity_total: null, is_active: true }));
    setRows([...rows, ...additions]);
  };

  return (
    <div className="mb-3 border-t pt-3" style={{ borderColor: 'var(--border)' }}>
      <p className="block font-data font-bold text-sm mb-1 text-off-white">
        option sets (size, color, …)
      </p>
      {optionSets.map((set, index) => (
        <div key={index} className="flex gap-2 mb-2 items-end">
          <div className="w-1/3">
            <label
              htmlFor={`option-set-name-${index}`}
              className="block font-data font-bold text-sm mb-1 text-off-white"
            >
              attribute name
            </label>
            <input
              id={`option-set-name-${index}`}
              className="w-full px-3 py-2 text-sm"
              placeholder="e.g. size"
              value={set.name}
              onChange={(e) =>
                setOptionSets(
                  optionSets.map((s, i) => (i === index ? { ...s, name: e.target.value } : s)),
                )
              }
            />
          </div>
          <div className="w-2/3">
            <label
              htmlFor={`option-set-values-${index}`}
              className="block font-data font-bold text-sm mb-1 text-off-white"
            >
              values (comma separated)
            </label>
            <input
              id={`option-set-values-${index}`}
              className="w-full px-3 py-2 text-sm"
              placeholder="e.g. Small, Medium, Large"
              value={set.values}
              onChange={(e) =>
                setOptionSets(
                  optionSets.map((s, i) => (i === index ? { ...s, values: e.target.value } : s)),
                )
              }
            />
          </div>
          <button
            onClick={() => setOptionSets(optionSets.filter((_, i) => i !== index))}
            className="font-mono text-sm tracking-wider uppercase"
            style={{ color: 'var(--danger-text)' }}
            aria-label="Remove option set"
          >
            ✕
          </button>
        </div>
      ))}
      <div className="flex gap-4 mb-3">
        <button
          onClick={() => setOptionSets([...optionSets, { name: '', values: '' }])}
          className="font-mono text-sm tracking-wider uppercase text-d-yellow hover:text-off-white"
        >
          + option set
        </button>
        <button
          onClick={generate}
          className="font-mono text-sm tracking-wider uppercase text-d-yellow hover:text-off-white"
        >
          generate combinations
        </button>
      </div>

      {rows.length > 0 && (
        <table className="w-full text-sm mb-2">
          <thead>
            <tr style={{ background: 'var(--row-alt)' }}>
              {['variant', 'stock (blank=shared)', 'active', ''].map((h) => (
                <th
                  key={h}
                  className="text-left px-2 py-1 font-mono text-sm tracking-wider uppercase text-off-white/55"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr
                key={row.id ?? optionsKey(row.options)}
                style={{ borderTop: '1px solid var(--border)' }}
              >
                <td className="px-2 py-1 font-data text-off-white">
                  {optionsTextWithNames(row.options)}
                </td>
                <td className="px-2 py-1">
                  <input
                    type="number"
                    className="w-24 px-2 py-1 text-sm"
                    value={row.quantity_total ?? ''}
                    onChange={(e) =>
                      setRows(
                        rows.map((r, i) =>
                          i === index ? { ...r, quantity_total: e.target.value } : r,
                        ),
                      )
                    }
                  />
                </td>
                <td className="px-2 py-1">
                  <input
                    type="checkbox"
                    checked={row.is_active}
                    onChange={(e) =>
                      setRows(
                        rows.map((r, i) =>
                          i === index ? { ...r, is_active: e.target.checked } : r,
                        ),
                      )
                    }
                  />
                </td>
                <td className="px-2 py-1">
                  <button
                    onClick={() => setRows(rows.filter((_, i) => i !== index))}
                    className="font-mono text-sm tracking-wider uppercase"
                    style={{ color: 'var(--danger-text)' }}
                    aria-label="Remove variant"
                  >
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
