import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, vi } from 'vitest';

/**
 * jsdom never decodes pictures and has no canvas, so a crop test has to supply both:
 * the source pixel size (via `naturalWidth`/`naturalHeight` + a `load` event) and a
 * stubbed `toBlob`. These helpers do that and confirm the crop.
 */

/** `drawImage` records what the crop actually cut out of the source. */
export function stubCanvas(outputType = 'image/webp') {
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback: BlobCallback) => {
    callback(new Blob(['cropped'], { type: outputType }));
  });
  return { drawImage };
}

/** The source rectangle `drawImage` was asked to copy: [sx, sy, sw, sh, dx, dy, dw, dh]. */
export function drawnRect(drawImage: ReturnType<typeof vi.fn>) {
  const args = drawImage.mock.calls[0];
  if (!args) throw new Error('drawImage was not called');
  return args.slice(1) as [number, number, number, number, number, number, number, number];
}

export async function loadCropPicture(width = 1200, height = 800) {
  const frame = await screen.findByRole('group', { name: /square crop frame/i });
  const picture = await waitFor(() => {
    const img = frame.querySelector('img');
    if (!img) throw new Error('crop picture is not loaded yet');
    return img;
  });
  Object.defineProperty(picture, 'naturalWidth', { configurable: true, value: width });
  Object.defineProperty(picture, 'naturalHeight', { configurable: true, value: height });
  fireEvent.load(picture);
  // The "use image" button unlocks once the source size is known.
  await waitFor(() => expect(screen.getByRole('button', { name: 'use image' })).toBeEnabled());
  return picture;
}

/** Loads the picture, then presses "use image". */
export async function confirmCrop(width = 1200, height = 800) {
  await loadCropPicture(width, height);
  fireEvent.click(screen.getByRole('button', { name: 'use image' }));
}
