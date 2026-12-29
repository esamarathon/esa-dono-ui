import { useState } from 'react';
import Card from '../../components/Card';
import { PHOTO_TALL, POLLS, imageFor, money } from './data';

/**
 * VARIANT C — "tiles and a side panel".
 * Options are square tiles in a grid, not rows; a tile carries the picture as its
 * main surface. Picking a picture opens a panel beside the grid (a bottom sheet on
 * phones) that keeps the whole poll visible while the crop is chosen, and the
 * "new option" tile opens the same panel with a label field on top.
 */
const FRAME = 220;

export default function VariantC() {
  const [staged, setStaged] = useState<Record<string, string | null>>({});
  const [panel, setPanel] = useState<{
    key: string;
    pollId: string;
    label: string;
    isNew?: boolean;
  } | null>(null);
  const [zoom, setZoom] = useState(1);

  const open = (key: string, pollId: string, label: string, isNew = false) => {
    setPanel({ key, pollId, label, isNew });
    setZoom(1);
  };

  return (
    <div className="space-y-4">
      {POLLS.map((poll) => (
        <Card key={poll.id}>
          <h2 className="font-data text-lg font-bold text-off-white">{poll.title}</h2>
          <div className="mt-3 flex max-lg:flex-col gap-4">
            <div className="grid min-w-0 flex-1 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-3">
              {poll.options.map((option) => {
                const image = imageFor(option, staged);
                return (
                  <div
                    key={option.id}
                    className="overflow-hidden rounded-sm"
                    style={{ background: 'var(--row-alt)' }}
                  >
                    <button
                      className="relative block aspect-square w-full overflow-hidden"
                      style={{ background: 'var(--border)' }}
                      onClick={() => open(option.id, poll.id, option.label)}
                      aria-label={`Picture for ${option.label}`}
                    >
                      {image ? (
                        <img src={image} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <span className="font-data text-xs text-off-white/45">no picture</span>
                      )}
                      <span
                        className="absolute inset-x-0 bottom-0 bg-black/60 px-2 py-1 text-left font-mono text-xs"
                        style={{ color: 'var(--d-yellow)' }}
                      >
                        picture
                      </span>
                    </button>
                    <div className="px-2 py-1">
                      <p className="truncate font-data text-sm text-off-white">{option.label}</p>
                      <p className="font-data text-xs text-off-white/55">
                        {money(option.votes_cents)}
                      </p>
                    </div>
                  </div>
                );
              })}
              <button
                className="flex aspect-square flex-col items-center justify-center rounded-sm border border-dashed font-mono text-sm"
                style={{ borderColor: 'var(--border)', color: 'var(--d-yellow)' }}
                onClick={() => open(`new-${poll.id}`, poll.id, 'New option', true)}
              >
                + new option
                <span className="mt-1 font-data text-xs text-off-white/45">with a picture</span>
              </button>
            </div>

            {panel?.pollId === poll.id && (
              <div
                className="w-full shrink-0 self-start rounded-sm p-3 lg:w-64 max-lg:fixed max-lg:inset-x-3 max-lg:bottom-20 max-lg:z-50"
                style={{ background: 'var(--surface-raised)', border: '1px solid var(--border)' }}
              >
                <div className="flex items-center justify-between">
                  <p className="font-data text-sm text-off-white">{panel.label}</p>
                  <button
                    className="font-mono text-sm text-off-white/55 hover:text-off-white"
                    onClick={() => setPanel(null)}
                    aria-label="Close panel"
                  >
                    ×
                  </button>
                </div>
                {panel.isNew && (
                  <input
                    className="mt-2 w-full px-2 py-1 text-sm"
                    placeholder="Option label"
                    aria-label="Option label"
                  />
                )}
                <div
                  role="group"
                  aria-label="Square crop frame"
                  className="relative mx-auto mt-2 overflow-hidden rounded-sm"
                  style={{ width: FRAME, height: FRAME, background: 'black' }}
                >
                  <img
                    src={PHOTO_TALL}
                    alt=""
                    aria-hidden="true"
                    className="absolute left-1/2 top-1/2 max-w-none -translate-x-1/2 -translate-y-1/2 rounded-sm"
                    style={{ width: FRAME * zoom }}
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-sm"
                    style={{ boxShadow: 'inset 0 0 0 2px var(--d-yellow)' }}
                  />
                </div>
                <input
                  aria-label="Zoom"
                  type="range"
                  min={1}
                  max={3}
                  step={0.1}
                  value={zoom}
                  onChange={(e) => setZoom(Number(e.target.value))}
                  className="mt-2 w-full"
                />
                <div className="mt-2 flex gap-2">
                  <button
                    className="btrl-button text-sm"
                    onClick={() => {
                      setStaged((s) => ({ ...s, [panel.key]: PHOTO_TALL }));
                      setPanel(null);
                    }}
                  >
                    use picture
                  </button>
                  <button
                    className="btrl-button btrl-button-outline text-sm"
                    onClick={() => setPanel(null)}
                  >
                    cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </Card>
      ))}
      <p className="font-data text-xs text-off-white/55">
        staged pictures:{' '}
        {Object.keys(staged).length === 0
          ? 'none yet — press a tile'
          : Object.entries(staged)
              .map(([key, value]) => `${key}=${value ? 'cropped' : 'cleared'}`)
              .join(' · ')}
      </p>
    </div>
  );
}
