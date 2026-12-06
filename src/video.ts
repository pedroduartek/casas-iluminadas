import { HttpError } from './http';

// Short clips recorded in the page (the camera, or a gallery clip re-recorded). Videos cannot be re-encoded in a Worker the way
// photos are, so they are checked instead: known container, small, short, no sound and no location data.
export const MAX_VIDEO_BYTES = 6 * 1024 * 1024;
// The camera stops at 5 s; a little slack for container rounding.
const MAX_VIDEO_MS = 6500;

export interface CheckedVideo {
  data: Uint8Array;
  mime: 'video/mp4' | 'video/webm';
}

const bad = (message = 'Vídeo inválido.') => new HttpError(400, 'invalid', message, { field: 'photos' });

// Location and XMP markers that a phone or editor may add to a clip.
const MARKERS = ['©xyz', 'loci', '<x:xmpmeta', 'LOCATION', 'com.apple.quicktime.location'].map((m) =>
  m === '©xyz' ? new Uint8Array([0xa9, 0x78, 0x79, 0x7a]) : new TextEncoder().encode(m),
);

function contains(haystack: Uint8Array, needle: Uint8Array): boolean {
  const first = needle[0]!;
  const last = haystack.length - needle.length;
  for (let i = haystack.indexOf(first); i !== -1 && i <= last; i = haystack.indexOf(first, i + 1)) {
    let j = 1;
    while (j < needle.length && haystack[i + j] === needle[j]) j++;
    if (j === needle.length) return true;
  }
  return false;
}

function assertNoMarkers(part: Uint8Array): void {
  for (const marker of MARKERS) {
    if (contains(part, marker)) throw bad('Este vídeo tem dados de localização. Grava-o com a câmara do site.');
  }
}

export function looksLikeVideo(data: Uint8Array): boolean {
  return isMp4(data) || isWebm(data);
}

function isMp4(data: Uint8Array): boolean {
  return data.length > 12 && data[4] === 0x66 && data[5] === 0x74 && data[6] === 0x79 && data[7] === 0x70; // 'ftyp'
}

function isWebm(data: Uint8Array): boolean {
  if (!(data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3)) return false;
  return contains(data.subarray(0, 64), new TextEncoder().encode('webm'));
}

export function checkVideo(data: Uint8Array): CheckedVideo {
  if (data.length > MAX_VIDEO_BYTES) throw bad('O vídeo é demasiado grande.');
  if (isMp4(data)) {
    checkMp4(data);
    return { data, mime: 'video/mp4' };
  }
  if (isWebm(data)) {
    // Metadata sits at the start or the end of a WebM file, never inside the frames.
    assertNoMarkers(data.subarray(0, 65536));
    assertNoMarkers(data.subarray(Math.max(0, data.length - 65536)));
    if (webmHasAudio(data.subarray(0, 65536))) throw noSound();
    return { data, mime: 'video/webm' };
  }
  throw bad();
}

function boxType(data: Uint8Array, at: number): string {
  return String.fromCharCode(data[at + 4]!, data[at + 5]!, data[at + 6]!, data[at + 7]!);
}

/** Walks the top-level boxes: every one but the media data is checked for location markers. */
function checkMp4(data: Uint8Array): void {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let at = 0;
  let sawMoov = false;
  while (at + 8 <= data.length) {
    let size = view.getUint32(at);
    let header = 8;
    if (size === 1) {
      if (at + 16 > data.length) throw bad();
      const big = view.getBigUint64(at + 8);
      if (big > BigInt(data.length)) throw bad();
      size = Number(big);
      header = 16;
    } else if (size === 0) {
      size = data.length - at;
    }
    if (size < header || at + size > data.length) throw bad();
    const type = boxType(data, at);
    if (type !== 'mdat' && type !== 'free' && type !== 'skip') assertNoMarkers(data.subarray(at, at + size));
    if (type === 'moov') {
      sawMoov = true;
      checkMp4Duration(data.subarray(at + header, at + size));
      if (mp4HasAudio(data.subarray(at + header, at + size))) throw noSound();
    }
    at += size;
  }
  if (!sawMoov) throw bad();
}

const noSound = () => bad('O vídeo não pode ter som.');

/** A sound track's handler box: 'hdlr', 4 bytes of version and flags, 4 bytes unused, then 'soun'. */
function mp4HasAudio(moov: Uint8Array): boolean {
  const hdlr = new TextEncoder().encode('hdlr');
  for (let i = moov.indexOf(0x68); i !== -1 && i + 16 <= moov.length; i = moov.indexOf(0x68, i + 1)) {
    if (moov[i + 1] !== hdlr[1] || moov[i + 2] !== hdlr[2] || moov[i + 3] !== hdlr[3]) continue;
    if (String.fromCharCode(moov[i + 12]!, moov[i + 13]!, moov[i + 14]!, moov[i + 15]!) === 'soun') return true;
  }
  return false;
}

/** WebM names each track's codec in a CodecID element (0x86); audio codecs start with "A_". */
function webmHasAudio(head: Uint8Array): boolean {
  for (let i = head.indexOf(0x86); i !== -1 && i + 3 < head.length; i = head.indexOf(0x86, i + 1)) {
    if ((head[i + 1]! & 0x80) && head[i + 2] === 0x41 && head[i + 3] === 0x5f) return true;
  }
  return false;
}

function checkMp4Duration(moov: Uint8Array): void {
  const view = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
  let at = 0;
  while (at + 8 <= moov.length) {
    const size = view.getUint32(at);
    if (size < 8 || at + size > moov.length) return;
    if (boxType(moov, at) === 'mvhd') {
      const version = moov[at + 8];
      const timescale = version === 1 ? view.getUint32(at + 28) : view.getUint32(at + 20);
      const duration = version === 1 ? Number(view.getBigUint64(at + 32)) : view.getUint32(at + 24);
      // Fragmented files from MediaRecorder leave this at 0: their length is then bound by size.
      if (timescale > 0 && (duration / timescale) * 1000 > MAX_VIDEO_MS) throw bad('O vídeo pode ter no máximo 5 segundos.');
      return;
    }
    at += size;
  }
}
