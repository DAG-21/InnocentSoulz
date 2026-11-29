// Dependency-free metadata stripping for JPEG and PNG. Images are not
// re-encoded; instead every segment/chunk that can carry metadata (EXIF, XMP,
// IPTC, comments, timestamps) is removed and the pixel data is left untouched.

export class InvalidImageError extends Error {}

export function sniffImage(bytes: Uint8Array): 'image/jpeg' | 'image/png' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && sig.every((b, i) => bytes[i] === b)) return 'image/png';
  return null;
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

// Dropped: APP1..APP13 (EXIF, XMP, IPTC/Photoshop, ...) and COM.
// Kept: APP0 (JFIF), APP14 (Adobe colour transform), APP15 and all image segments.
const isMetadataMarker = (m: number) => (m >= 0xe1 && m <= 0xed) || m === 0xfe;

export function stripJpeg(bytes: Uint8Array): Uint8Array {
  const out: Uint8Array[] = [bytes.subarray(0, 2)];
  let i = 2;
  while (i < bytes.length) {
    if (bytes[i] !== 0xff) throw new InvalidImageError('malformed JPEG');
    const marker = bytes[i + 1];
    if (marker === undefined) throw new InvalidImageError('malformed JPEG');
    if (marker === 0xff) {
      i += 1; // fill byte
      continue;
    }
    if (marker === 0xd9) {
      out.push(bytes.subarray(i, i + 2));
      return concat(out); // anything after EOI (MPF, gain maps, appended data) is dropped
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(bytes.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (i + 4 > bytes.length) throw new InvalidImageError('malformed JPEG');
    const end = i + 2 + ((bytes[i + 2] << 8) | bytes[i + 3]);
    if (end > bytes.length) throw new InvalidImageError('malformed JPEG');
    if (!isMetadataMarker(marker)) out.push(bytes.subarray(i, end));
    i = end;
    if (marker === 0xda) {
      // Entropy-coded data runs until the next real marker (not FF00 stuffing or RSTn).
      const scanStart = i;
      while (
        i + 1 < bytes.length &&
        !(bytes[i] === 0xff && bytes[i + 1] !== 0x00 && !(bytes[i + 1] >= 0xd0 && bytes[i + 1] <= 0xd7))
      ) {
        i += 1;
      }
      out.push(bytes.subarray(scanStart, i));
    }
  }
  throw new InvalidImageError('truncated JPEG (no EOI)');
}

const PNG_METADATA_CHUNKS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);

export function stripPng(bytes: Uint8Array): Uint8Array {
  const out: Uint8Array[] = [bytes.subarray(0, 8)];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let i = 8;
  while (i < bytes.length) {
    if (i + 12 > bytes.length) throw new InvalidImageError('malformed PNG');
    const len = view.getUint32(i);
    const type = String.fromCharCode(...bytes.subarray(i + 4, i + 8));
    const end = i + 12 + len;
    if (end > bytes.length) throw new InvalidImageError('malformed PNG');
    if (!PNG_METADATA_CHUNKS.has(type)) out.push(bytes.subarray(i, end));
    i = end;
    if (type === 'IEND') return concat(out); // data after IEND is dropped
  }
  throw new InvalidImageError('truncated PNG (no IEND)');
}

export function stripMetadata(bytes: Uint8Array): { bytes: Uint8Array; contentType: string } {
  const contentType = sniffImage(bytes);
  if (contentType === 'image/jpeg') return { bytes: stripJpeg(bytes), contentType };
  if (contentType === 'image/png') return { bytes: stripPng(bytes), contentType };
  throw new InvalidImageError('only JPEG and PNG are accepted');
}
