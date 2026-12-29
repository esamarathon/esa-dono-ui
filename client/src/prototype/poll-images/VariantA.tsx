import { useState } from 'react';
import Card from '../../components/Card';
import { PHOTO_WIDE, POLLS, imageFor, money, type ProtoOption } from './data';

/**
 * VARIANT A — "the row opens up".
 * No dialog anywhere: pressing "image" grows that option's row into a crop
 * strip (frame on the left, zoom and buttons on the right), and the same strip
 * opens under the "new option" row. Everything happens in the list you are
 * already reading, so the poll's other options stay on screen.
 */
export default function VariantA() {
  const [staged, setStaged] = useState<Record<string, string | null>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);

  const start = (key: string) => {
    setOpen(open === key ? null : key);
    setZoom(1);
  };
  const save = (key: string) => {
    setStaged((s) => ({ ...s, [key]: PHOTO_WIDE }));
    setOpen(null);
  };

  const strip = (key: string) => (
    <div className="flex max-md:flex-col items-start gap-3 px-2 pb-2">
      <div
        className="relative shrink-0 overflow-hidden rounded-sm"
        style={{ width: 200, height: 200, background: 'black' }}
      >
        <img
          src={PHOTO_WIDE}
          alt="crop frame preview"
          className="absolute left-1/2 top-1/2 max-w-none rounded-sm"
          style={{ width: 267 * zoom, transform: 'translate(-50%,-50%)' }}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-sm"
          style={{ boxShadow: 'inset 0 0 0 2px var(--d-yellow)' }}
        />
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <label className="block font-data text-xs text-off-white/70">
          zoom {zoom.toFixed(1)}× · square crop
        </label>
        <input
          aria-label="Zoom"
          type="range"
          min={1}
          max={3}
          step={0.1}
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
          className="w-full"
        />
        <div className="flex flex-wrap gap-2">
          <button className="btrl-button text-sm" onClick={() => save(key)}>
            save crop
          </button>
          <button className="btrl-button btrl-button-outline text-sm" onClick={() => setOpen(null)}>
            cancel
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      {POLLS.map((poll) => (
        <Card key={poll.id}>
          <h2 className="font-data text-lg font-bold text-off-white">{poll.title}</h2>
          <div className="mt-2 space-y-1">
            {poll.options.map((option: ProtoOption) => {
              const image = imageFor(option, staged);
              return (
                <div
                  key={option.id}
                  className="rounded-sm"
                  style={{ background: 'var(--row-alt)' }}
                >
                  <div className="flex items-center gap-x-3 px-2 py-1 text-sm max-md:flex-wrap">
                    <span
                      className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-sm"
                      style={{ background: 'var(--border)' }}
                    >
                      {image ? (
                        <img src={image} alt="" className="h-8 w-8 object-cover" />
                      ) : (
                        <span className="font-data text-xs text-off-white/40">—</span>
                      )}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-data text-off-white">
                      {option.label}
                    </span>
                    <span className="font-data text-off-white/55">{money(option.votes_cents)}</span>
                    <button
                      className="font-mono text-sm hover:underline"
                      style={{ color: 'var(--accent-text)' }}
                      onClick={() => start(option.id)}
                    >
                      {open === option.id ? 'close' : 'image'}
                    </button>
                    {image && (
                      <button
                        className="font-mono text-sm hover:underline"
                        style={{ color: 'var(--danger-text)' }}
                        onClick={() => setStaged((s) => ({ ...s, [option.id]: null }))}
                      >
                        clear
                      </button>
                    )}
                  </div>
                  {open === option.id && strip(option.id)}
                </div>
              );
            })}
            <div className="rounded-sm" style={{ background: 'var(--row-alt)' }}>
              <div className="flex items-center gap-2 px-2 py-1">
                <input className="min-w-0 flex-1 px-2 py-1 text-sm" placeholder="New option..." />
                <button
                  className="font-mono text-sm hover:underline"
                  style={{ color: 'var(--accent-text)' }}
                  onClick={() => start(`new-${poll.id}`)}
                >
                  add with image
                </button>
                <button className="btrl-button btrl-button-ghost text-sm">add</button>
              </div>
              {open === `new-${poll.id}` && strip(`new-${poll.id}`)}
            </div>
          </div>
        </Card>
      ))}
      <StateLine staged={staged} />
    </div>
  );
}

function StateLine({ staged }: { staged: Record<string, string | null> }) {
  const entries = Object.entries(staged);
  return (
    <p className="font-data text-xs text-off-white/55">
      staged pictures:{' '}
      {entries.length === 0
        ? 'none yet — press "image" on an option'
        : entries.map(([key, value]) => `${key}=${value ? 'cropped' : 'cleared'}`).join(' · ')}
    </p>
  );
}
