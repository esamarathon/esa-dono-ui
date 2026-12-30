import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import Modal from './Modal';
import { MAX_CROP_PX } from '../lib/imageUpload';

/**
 * Square crop step (#615) for the staff image uploads: a fixed square frame with the
 * picture dragged under it (pointer or arrow keys) and zoomed. Confirm hands the
 * cropped file to the caller's existing upload call, so the server contract is
 * unchanged — one image in, `{ url }` out.
 *
 * Shape chosen from the three variants on the throwaway prototype branch
 * `prototype/poll-option-images`: a centred dialog, the picture panned under the
 * frame.
 *
 * The preview is a data URL, not an object URL: production `img-src` allows
 * `'self' data: https:` and no `blob:` (`security-headers.conf`).
 */

/** Side of the square frame in CSS pixels. The output keeps the frame's aspect. */
const STAGE = 320;
const MAX_ZOOM = 3;
/** Arrow-key nudge in CSS pixels; Shift moves ten times as far. */
const NUDGE = 1;

interface Size {
  w: number;
  h: number;
}

interface View {
  zoom: number;
  /** Offset of the picture's top-left from the frame's top-left; always ≤ 0. */
  x: number;
  y: number;
}

/** The picture fills the frame at 1× (cover), so dragging never uncovers an empty edge. */
function fitted(size: Size, zoom: number) {
  const scale = Math.max(STAGE / size.w, STAGE / size.h) * zoom;
  return { scale, width: size.w * scale, height: size.h * scale };
}

function clampView(view: View, size: Size): View {
  const { width, height } = fitted(size, view.zoom);
  return {
    zoom: view.zoom,
    x: Math.min(0, Math.max(STAGE - width, view.x)),
    y: Math.min(0, Math.max(STAGE - height, view.y)),
  };
}

/** Zooms around the point at the frame's centre, so the chosen part does not jump. */
function zoomTo(view: View, size: Size, zoom: number): View {
  const before = fitted(size, view.zoom).scale;
  const after = fitted(size, zoom).scale;
  const sourceX = (STAGE / 2 - view.x) / before;
  const sourceY = (STAGE / 2 - view.y) / before;
  return clampView({ zoom, x: STAGE / 2 - sourceX * after, y: STAGE / 2 - sourceY * after }, size);
}

/** Sub-pixel offsets are noise in a pixel crop; -0 becomes 0 so drawn rectangles compare. */
function px(n: number) {
  const rounded = Math.round(n * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

/** The square of the source the frame covers, and the square output it draws to. */
function cropRect(view: View, size: Size) {
  const { scale } = fitted(size, view.zoom);
  const side = STAGE / scale;
  return {
    sx: px(-view.x / scale),
    sy: px(-view.y / scale),
    side: px(side),
    out: Math.max(1, Math.min(MAX_CROP_PX, Math.round(side))),
  };
}

/** `blob.type` is what the browser really encoded; some return PNG for image/webp. */
function extensionFor(type: string) {
  return type === 'image/png' ? 'png' : type === 'image/jpeg' ? 'jpg' : 'webp';
}

export default function ImageCropDialog({
  file,
  onCancel,
  onConfirm,
  thumbnails,
}: {
  file: File;
  onCancel: () => void;
  onConfirm: (cropped: File) => void;
  /** The pictures already on the other options, so the crop can be judged beside them. */
  thumbnails?: { src: string; alt: string }[];
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 });
  const [error, setError] = useState('');
  const picture = useRef<HTMLImageElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; view: View } | null>(null);

  useEffect(() => {
    const reader = new FileReader();
    reader.onload = () => setSrc(String(reader.result));
    reader.onerror = () => setError('Could not read this file.');
    reader.readAsDataURL(file);
    return () => reader.abort();
  }, [file]);

  // Centre the picture once its real pixel size is known.
  useEffect(() => {
    if (!size) return;
    const { width, height } = fitted(size, 1);
    setView({ zoom: 1, x: (STAGE - width) / 2, y: (STAGE - height) / 2 });
  }, [size]);

  // Escape closes the crop only. The reward form sits in its own Modal, whose Escape
  // listener is on the same window: a capture-phase listener stops the event first.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      onCancel();
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [onCancel]);

  const nudge = (dx: number, dy: number) => {
    if (!size) return;
    // The picture follows the arrow: pressing right slides it right under the frame.
    setView((v) => clampView({ ...v, x: v.x + dx, y: v.y + dy }, size));
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!size) return;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* jsdom and older browsers have no pointer capture */
    }
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, view };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || start.id !== e.pointerId || !size) return;
    setView(
      clampView(
        {
          ...start.view,
          x: start.view.x + (e.clientX - start.x),
          y: start.view.y + (e.clientY - start.y),
        },
        size,
      ),
    );
  };

  const endDrag = () => {
    drag.current = null;
  };

  const handleConfirm = () => {
    const img = picture.current;
    if (!img || !size) return;
    const { sx, sy, side, out } = cropRect(view, size);
    const canvas = document.createElement('canvas');
    canvas.width = out;
    canvas.height = out;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setError('This browser cannot crop images.');
      return;
    }
    ctx.drawImage(img, sx, sy, side, side, 0, 0, out, out);
    const base = (file.name || 'image').replace(/\.[^.]+$/, '');
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setError('Could not crop this image.');
          return;
        }
        const type = blob.type || 'image/webp';
        onConfirm(new File([blob], `${base}-cropped.${extensionFor(type)}`, { type }));
      },
      'image/webp',
      0.9,
    );
  };

  const { width, height } = size ? fitted(size, view.zoom) : { width: 0, height: 0 };
  const out = size ? cropRect(view, size).out : 0;

  return (
    <Modal title="crop image" onClose={onCancel}>
      <div className="flex flex-col items-center gap-3">
        <div
          role="group"
          aria-label="Square crop frame. Drag the picture, or use the arrow keys, to choose the part to keep."
          tabIndex={0}
          className="relative overflow-hidden rounded-sm bg-black"
          style={{ width: STAGE, height: STAGE, touchAction: 'none', cursor: 'grab' }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={(e) => {
            const step = e.shiftKey ? NUDGE * 10 : NUDGE;
            const moves: Record<string, [number, number]> = {
              ArrowLeft: [-step, 0],
              ArrowRight: [step, 0],
              ArrowUp: [0, -step],
              ArrowDown: [0, step],
            };
            const move = moves[e.key];
            if (!move) return;
            e.preventDefault();
            nudge(move[0]!, move[1]!);
          }}
        >
          {src && (
            <img
              ref={picture}
              src={src}
              alt=""
              aria-hidden="true"
              draggable={false}
              onLoad={(e) =>
                setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
              }
              style={{
                position: 'absolute',
                left: view.x,
                top: view.y,
                width,
                height,
                maxWidth: 'none',
                userSelect: 'none',
              }}
            />
          )}
          {/* The frame itself is the crop window. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-sm"
            style={{ boxShadow: 'inset 0 0 0 2px var(--d-yellow)' }}
          />
        </div>

        <div className="flex w-full items-center gap-3">
          <label htmlFor="crop-zoom" className="font-data text-sm text-off-white">
            zoom
          </label>
          <input
            id="crop-zoom"
            aria-label="Zoom"
            type="range"
            min={1}
            max={MAX_ZOOM}
            step={0.1}
            value={view.zoom}
            disabled={!size}
            className="flex-1 min-w-0"
            onChange={(e) => size && setView((v) => zoomTo(v, size, Number(e.target.value)))}
          />
        </div>

        {thumbnails && thumbnails.length > 0 && (
          <div className="flex w-full flex-wrap gap-2">
            {thumbnails.map((thumb) => (
              <img
                key={thumb.alt}
                src={thumb.src}
                alt={thumb.alt}
                title={thumb.alt}
                className="h-10 w-10 shrink-0 rounded-sm object-cover"
              />
            ))}
          </div>
        )}

        <p className="font-data text-xs text-off-white/55">
          square crop · {out} × {out} px
        </p>
        {error && (
          <p role="alert" className="font-data text-sm" style={{ color: 'var(--danger-text)' }}>
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 w-full">
          <button type="button" onClick={onCancel} className="btrl-button btrl-button-outline">
            cancel
          </button>
          <button type="button" onClick={handleConfirm} disabled={!size} className="btrl-button">
            use image
          </button>
        </div>
      </div>
    </Modal>
  );
}
