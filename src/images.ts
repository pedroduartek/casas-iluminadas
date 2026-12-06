import { HttpError } from './http';

export interface CleanJpeg {
  data: Uint8Array;
  width: number;
  height: number;
}

const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const EOI = 0xd9;
const SOS = 0xda;

function bad(): HttpError {
  return new HttpError(400, 'invalid_image', 'Só são aceites fotos em formato JPEG.');
}

const isRestart = (marker: number) => marker >= 0xd0 && marker <= 0xd7;
const isMetadata = (marker: number) => (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;

/**
 * Walks the whole JPEG (every segment, including those between progressive scans),
 * keeps only what is needed to draw the image and drops every metadata segment
 * (EXIF with GPS position, XMP, ICC, comments). Anything after the end marker is refused.
 */
export function sanitizeJpeg(bytes: Uint8Array, maxSide: number): CleanJpeg {
  const n = bytes.length;
  if (n < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw bad();

  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let width = 0;
  let height = 0;
  let scans = 0;
  let pos = 2;

  for (;;) {
    if (pos + 2 > n || bytes[pos] !== 0xff) throw bad();
    while (pos + 1 < n && bytes[pos + 1] === 0xff) pos++; // fill bytes
    if (pos + 2 > n) throw bad();
    const marker = bytes[pos + 1]!;

    if (marker === EOI) {
      if (pos + 2 !== n || scans === 0) throw bad();
      kept.push(bytes.subarray(pos, n));
      break;
    }
    if (marker === 0xd8 || marker === 0x00 || marker === 0x01 || isRestart(marker)) throw bad();
    if (pos + 4 > n) throw bad();

    const length = (bytes[pos + 2]! << 8) | bytes[pos + 3]!;
    const end = pos + 2 + length;
    if (length < 2 || end > n) throw bad();

    if (SOF_MARKERS.has(marker)) {
      if (length < 8) throw bad();
      height = (bytes[pos + 5]! << 8) | bytes[pos + 6]!;
      width = (bytes[pos + 7]! << 8) | bytes[pos + 8]!;
    }

    if (marker === SOS) {
      if (width === 0) throw bad();
      scans++;
      // Entropy-coded data runs until a marker that is neither stuffing (FF00) nor a restart (FFD0-D7).
      let scan = end;
      while (scan + 1 < n) {
        if (bytes[scan] === 0xff) {
          const next = bytes[scan + 1]!;
          if (next === 0x00 || isRestart(next)) {
            scan += 2;
            continue;
          }
          if (next !== 0xff) break;
        }
        scan++;
      }
      if (scan + 1 >= n) throw bad();
      kept.push(bytes.subarray(pos, scan));
      pos = scan;
      continue;
    }

    if (!isMetadata(marker)) kept.push(bytes.subarray(pos, end));
    pos = end;
  }

  if (width < 1 || height < 1) throw bad();
  if (width > maxSide || height > maxSide) {
    throw new HttpError(400, 'invalid_image', 'A foto tem dimensões demasiado grandes.');
  }

  const total = kept.reduce((sum, part) => sum + part.length, 0);
  const data = new Uint8Array(total);
  let offset = 0;
  for (const part of kept) {
    data.set(part, offset);
    offset += part.length;
  }
  return { data, width, height };
}
