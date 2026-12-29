import { useState, type PointerEvent } from 'react';
import Card from '../../components/Card';
import Modal from '../../components/Modal';
import { PHOTO_WIDE, POLLS, imageFor, money } from './data';

/**
 * VARIANT B — "a proper dialog".
 * Pressing "image" opens a centred dialog with a large 320 px square frame; the
 * picture is dragged under the frame (the crop window itself never moves) and a
 * slider zooms. A strip of the poll's other options sits in the dialog footer, so
 * the staff member can see what the row will look like next to it.
 */
const FRAME = 320;
const RATIO = 600 / 800;

export default function VariantB() {
  const [staged, setStaged] = useState<Record<string, string | null>>({});
  const [crop, setCrop] = useState<{ key: string; pollId: string } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [drag, setDrag] = useState<{ x: number; y: number; panX: number; panY: number } | null>(
    null,
  );

  const open = (key: string, pollId: string) => {
    setCrop({ key, pollId });
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  // Cover the frame at 1×: the 800×600 sample fills the square and zooms on.
  const width = FRAME * zoom * (1 / RATIO);
  const height = FRAME * zoom;
  const clamp = (x: number, y: number) => ({
    x: Math.min(0, Math.max(FRAME - width, x)),
    y: Math.min(0, Math.max(FRAME - height, y)),
  });

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    setDrag({ x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y });
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    setPan(clamp(drag.panX + (e.clientX - drag.x), drag.panY + (e.clientY - drag.y)));
  };

  return (
    <div className="space-y-4">
      {POLLS.map((poll) => (
        <Card key={poll.id}>
          <h2 className="font-data text-lg font-bold text-off-white">{poll.title}</h2>
          <div className="mt-2 space-y-1">
            {poll.options.map((option) => {
              const image = imageFor(option, staged);
              return (
                <div
                  key={option.id}
                  className="flex items-center gap-x-3 rounded-sm px-2 py-1 text-sm max-md:flex-wrap"
                  style={{ background: 'var(--row-alt)' }}
                >
                  {image ? (
                    <img
                      src={image}
                      alt={`${option.label} picture`}
                      className="h-8 w-8 shrink-0 rounded-sm object-cover"
                    />
                  ) : (
                    <span
                      className="h-8 w-8 shrink-0 rounded-sm"
                      style={{ background: 'var(--border)' }}
                    />
                  )}
                  <span className="min-w-0 flex-1 truncate font-data text-off-white">
                    {option.label}
                  </span>
                  <span className="font-data text-off-white/55">{money(option.votes_cents)}</span>
                  <button
                    className="font-mono text-sm hover:underline"
                    style={{ color: 'var(--accent-text)' }}
                    onClick={() => open(option.id, poll.id)}
                  >
                    image
                  </button>
                  {image && (
                    <button
                      className="font-mono text-sm hover:underline"
                      style={{ color: 'var(--danger-text)' }}
                      onClick={() => setStaged((s) => ({ ...s, [option.id]: null }))}
                    >
                      remove
                    </button>
                  )}
                </div>
              );
            })}
            <div className="mt-2 flex items-center gap-2">
              <input className="min-w-0 flex-1 px-2 py-1 text-sm" placeholder="New option..." />
              <button
                className="btrl-button btrl-button-ghost text-sm"
                onClick={() => open(`new-${poll.id}`, poll.id)}
              >
                + image
              </button>
              <button className="btrl-button btrl-button-ghost text-sm">add</button>
            </div>
          </div>
        </Card>
      ))}

      {crop && (
        <Modal title="crop image" onClose={() => setCrop(null)}>
          <div
            role="group"
            aria-label="Square crop frame"
            className="relative mx-auto overflow-hidden rounded-sm"
            style={{ width: FRAME, height: FRAME, background: 'black', touchAction: 'none' }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={() => setDrag(null)}
            onPointerLeave={() => setDrag(null)}
          >
            <img
              src={PHOTO_WIDE}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="absolute max-w-none"
              style={{ width, height, left: pan.x, top: pan.y }}
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-sm"
              style={{
                boxShadow: 'inset 0 0 0 2px var(--d-yellow)',
              }}
            />
          </div>
          <div className="mt-3 flex items-center gap-3">
            <label className="font-data text-sm text-off-white">zoom</label>
            <input
              aria-label="Zoom"
              type="range"
              min={1}
              max={3}
              step={0.1}
              value={zoom}
              className="min-w-0 flex-1"
              onChange={(e) => {
                const next = Number(e.target.value);
                setZoom(next);
                setPan(clamp(pan.x, pan.y));
              }}
            />
          </div>
          <div className="mt-3 flex gap-2">
            {POLLS.find((p) => p.id === crop.pollId)?.options.map((o) => {
              const image = imageFor(o, staged);
              return (
                <span
                  key={o.id}
                  title={o.label}
                  className="h-10 w-10 overflow-hidden rounded-sm"
                  style={{ background: 'var(--border)' }}
                >
                  {image && <img src={image} alt={o.label} className="h-10 w-10 object-cover" />}
                </span>
              );
            })}
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <button className="btrl-button btrl-button-outline" onClick={() => setCrop(null)}>
              cancel
            </button>
            <button
              className="btrl-button"
              onClick={() => {
                setStaged((s) => ({ ...s, [crop.key]: PHOTO_WIDE }));
                setCrop(null);
              }}
            >
              use image
            </button>
          </div>
        </Modal>
      )}

      <p className="font-data text-xs text-off-white/55">
        staged pictures:{' '}
        {Object.keys(staged).length === 0
          ? 'none yet — press "image" on an option'
          : Object.entries(staged)
              .map(([key, value]) => `${key}=${value ? 'cropped' : 'cleared'}`)
              .join(' · ')}
      </p>
    </div>
  );
}
