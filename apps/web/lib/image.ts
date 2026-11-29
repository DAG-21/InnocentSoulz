export const MAX_EDGE_PX = 1600;
export const JPEG_QUALITY = 0.8;

/** Scale (width, height) down so the longest edge is at most MAX_EDGE_PX. Never upscales. */
export function fitWithin(width: number, height: number, max = MAX_EDGE_PX) {
  const longest = Math.max(width, height);
  if (longest <= max) return { width, height };
  const scale = max / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Re-encode a decoded frame (video or image) to a JPEG blob via canvas. The canvas
 * re-encode also drops all EXIF metadata.
 */
export function compressToJpeg(
  source: HTMLVideoElement,
): Promise<Blob> {
  const { width, height } = fitWithin(source.videoWidth, source.videoHeight);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('canvas unavailable'));
  ctx.drawImage(source, 0, 0, width, height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/jpeg', JPEG_QUALITY),
  );
}
