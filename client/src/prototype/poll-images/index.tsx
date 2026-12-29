import { useSearchParams } from 'react-router-dom';
import PrototypeSwitcher from '../PrototypeSwitcher';
import VariantA from './VariantA';
import VariantB from './VariantB';
import VariantC from './VariantC';

/**
 * PROTOTYPE — throwaway, answers one question, not production code.
 *
 * "What should the staff poll-option picture step look like?"
 * Three structurally different variants of the same fake polls, switchable with
 * `?variant=A|B|C`. Run `npm run prototype:poll-images` and press the floating
 * arrows (or ← →). Nothing is fetched and nothing is saved.
 *
 * A — the option row opens into an inline crop strip (no dialog)
 * B — a centred dialog with a large frame; the picture is dragged under it
 * C — options as tiles, the crop in a panel beside the grid
 */
const VARIANTS = [
  { key: 'A', name: 'row opens up (inline crop)' },
  { key: 'B', name: 'centred dialog, picture pans' },
  { key: 'C', name: 'tiles + side panel' },
];

export default function PollImagesPrototype() {
  const [params] = useSearchParams();
  const variant = params.get('variant') ?? 'A';

  return (
    <div className="mx-auto max-w-5xl px-4 pb-28 pt-6">
      <div className="mb-2 flex flex-wrap items-baseline gap-3">
        <h1 className="font-display text-3xl uppercase text-off-white">polls</h1>
        <span
          className="rounded-full px-2 py-0.5 font-mono text-xs"
          style={{ background: 'var(--row-alt)', color: 'var(--d-yellow)' }}
        >
          prototype · staff option pictures
        </span>
      </div>
      <p className="mb-5 max-w-2xl font-body text-sm text-off-white/55">
        The same fake polls in all three variants. Press “image” (or a tile) to choose a picture;
        the picture you picked shows on the option. Nothing is saved or uploaded.
      </p>

      {variant === 'B' ? <VariantB /> : variant === 'C' ? <VariantC /> : <VariantA />}

      <PrototypeSwitcher variants={VARIANTS} />
    </div>
  );
}
