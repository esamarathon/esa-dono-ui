/**
 * The rules `server/lib/uploads.ts` enforces on an image upload, checked in the browser
 * before the crop frame appears so nobody crops a file the server would refuse (#615).
 * The messages are the server's own: a cropped upload reports what it always reported.
 */

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** Output cap for the square crop. The 32 px option tile and the 160 px reward picture
 *  never need more, and the cap keeps the cropped file well under 8 MB. */
export const MAX_CROP_PX = 800;

export function imageFileError(file: File): string | null {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type))
    return `Unsupported image type: ${file.type || 'unknown'}. Allowed: jpeg, png, webp, gif.`;
  if (file.size > MAX_IMAGE_BYTES) return 'File too large';
  return null;
}
