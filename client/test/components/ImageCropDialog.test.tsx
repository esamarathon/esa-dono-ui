import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ImageCropDialog from '../../src/components/ImageCropDialog';
import { imageFileError } from '../../src/lib/imageUpload';
import { confirmCrop, drawnRect, loadCropPicture, stubCanvas } from '../helpers/crop';

function renderCrop(name = 'photo.png', thumbnails?: { src: string; alt: string }[]) {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  const view = render(
    <ImageCropDialog
      file={new File(['x'], name, { type: 'image/png' })}
      onCancel={onCancel}
      onConfirm={onConfirm}
      thumbnails={thumbnails}
    />,
  );
  return { onCancel, onConfirm, unmount: view.unmount };
}

const picture = () =>
  screen.getByRole('group', { name: /square crop frame/i }).querySelector('img')!;

describe('ImageCropDialog', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('refuses the file types and the size the server would refuse (#615)', () => {
    expect(imageFileError(new File(['x'], 'a.tiff', { type: 'image/tiff' }))).toBe(
      'Unsupported image type: image/tiff. Allowed: jpeg, png, webp, gif.',
    );
    const big = new File(['x'], 'big.png', { type: 'image/png' });
    Object.defineProperty(big, 'size', { value: 8 * 1024 * 1024 + 1 });
    expect(imageFileError(big)).toBe('File too large');
    expect(imageFileError(new File(['x'], 'ok.webp', { type: 'image/webp' }))).toBeNull();
    expect(imageFileError(new File(['x'], 'edge.png', { type: 'image/png' }))).toBeNull();
  });

  it('offers a square frame and hands a cropped square file to the upload (#615)', async () => {
    const { drawImage } = stubCanvas();
    const { onConfirm } = renderCrop();
    await confirmCrop();

    // A 1200×800 source: the largest centred square is 800×800 at (200, 0).
    expect(drawnRect(drawImage)).toEqual([200, 0, 800, 800, 0, 0, 800, 800]);
    const cropped = onConfirm.mock.calls[0]![0] as File;
    expect(cropped.name).toBe('photo-cropped.webp');
    expect(cropped.type).toBe('image/webp');
  });

  it('frames a wide and a tall source the same way (#615)', async () => {
    const wide = stubCanvas();
    const first = renderCrop();
    await confirmCrop(1200, 800);
    const wideRect = drawnRect(wide.drawImage);
    expect(wideRect).toEqual([200, 0, 800, 800, 0, 0, 800, 800]);
    first.unmount();

    // Same framing, rotated: the centred square measures the shorter side either way.
    const tall = stubCanvas();
    renderCrop();
    await confirmCrop(800, 1200);
    expect(drawnRect(tall.drawImage)).toEqual([0, 200, 800, 800, 0, 0, 800, 800]);
  });

  it('keeps a small picture small instead of upscaling it (#615)', async () => {
    const { drawImage } = stubCanvas();
    const { onConfirm } = renderCrop();
    await confirmCrop(200, 200);
    expect(drawnRect(drawImage)).toEqual([0, 0, 200, 200, 0, 0, 200, 200]);
    expect(onConfirm).toHaveBeenCalled();
  });

  it('caps the output at 800×800 however large the source is (#615)', async () => {
    const { drawImage } = stubCanvas();
    renderCrop();
    await confirmCrop(4000, 3000);
    expect(drawnRect(drawImage)).toEqual([500, 0, 3000, 3000, 0, 0, 800, 800]);
  });

  it('zooms into the middle of the frame and reports the output size (#615)', async () => {
    const { drawImage } = stubCanvas();
    renderCrop();
    await loadCropPicture(1200, 800);
    expect(screen.getByText('square crop · 800 × 800 px')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Zoom'), { target: { value: '2' } });
    expect(screen.getByText('square crop · 400 × 400 px')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'use image' }));
    expect(drawnRect(drawImage)).toEqual([400, 200, 400, 400, 0, 0, 400, 400]);
  });

  it('moves the picture with a drag and with the arrow keys (#615)', async () => {
    renderCrop();
    await loadCropPicture(1200, 800);
    // Centred: the picture is 480 px wide inside the 320 px frame.
    expect(picture()).toHaveStyle({ left: '-80px' });

    // Drag right 40 px: the picture follows the pointer under the frame.
    fireEvent.pointerDown(screen.getByRole('group', { name: /square crop frame/i }), {
      pointerId: 1,
      clientX: 100,
      clientY: 100,
    });
    fireEvent.pointerMove(screen.getByRole('group', { name: /square crop frame/i }), {
      pointerId: 1,
      clientX: 140,
      clientY: 100,
    });
    fireEvent.pointerUp(screen.getByRole('group', { name: /square crop frame/i }), {
      pointerId: 1,
    });
    expect(picture()).toHaveStyle({ left: '-40px' });

    const frame = screen.getByRole('group', { name: /square crop frame/i });
    fireEvent.keyDown(frame, { key: 'ArrowRight' });
    expect(picture()).toHaveStyle({ left: '-39px' });
    fireEvent.keyDown(frame, { key: 'ArrowRight', shiftKey: true });
    expect(picture()).toHaveStyle({ left: '-29px' });
    // The picture cannot slide past the frame's edges.
    fireEvent.keyDown(frame, { key: 'ArrowLeft', shiftKey: true });
    expect(picture()).toHaveStyle({ left: '-39px' });
  });

  it('shows the pictures already on the other options (#615)', async () => {
    stubCanvas();
    renderCrop('photo.png', [
      { src: '/api/uploads/a.webp', alt: 'Runner A' },
      { src: '/api/uploads/c.webp', alt: 'Runner C' },
    ]);
    await loadCropPicture();
    expect(screen.getByAltText('Runner A')).toHaveAttribute('src', '/api/uploads/a.webp');
    expect(screen.getByAltText('Runner C')).toHaveAttribute('src', '/api/uploads/c.webp');
  });

  it('cancels without cropping, from the button or Escape (#615)', async () => {
    stubCanvas();
    const { onCancel, onConfirm } = renderCrop();
    await loadCropPicture();
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('names the file from the type the browser really produced (#615)', async () => {
    stubCanvas('image/png');
    const { onConfirm } = renderCrop();
    await confirmCrop();
    const cropped = onConfirm.mock.calls[0]![0] as File;
    expect(cropped.name).toBe('photo-cropped.png');
    expect(cropped.type).toBe('image/png');
  });
});
