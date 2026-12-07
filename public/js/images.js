// Photos are resized and re-encoded on the phone before upload: smaller files, and the
// re-encode drops EXIF metadata such as the GPS position where the photo was taken.

const MAX_INPUT_BYTES = 40 * 1024 * 1024;
const FULL_MAX_BYTES = 2.8 * 1024 * 1024;

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Não foi possível abrir esta foto. Experimenta outra.'));
    };
    img.src = url;
  });
}

function encode(img, maxSide, quality) {
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Não foi possível preparar esta foto.'))),
      'image/jpeg',
      quality,
    );
  });
}

export async function preparePhoto(file) {
  if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|heic|heif|gif|avif)$/i.test(file.name)) {
    throw new Error('Escolhe um ficheiro de imagem.');
  }
  if (file.size > MAX_INPUT_BYTES) throw new Error('Esta foto é demasiado grande.');
  const { img, url } = await loadImage(file);
  try {
    let full = await encode(img, 1600, 0.82);
    if (full.size > FULL_MAX_BYTES) full = await encode(img, 1280, 0.72);
    if (full.size > FULL_MAX_BYTES) throw new Error('Esta foto é demasiado grande.');
    const thumb = await encode(img, 480, 0.72);
    return { full, thumb, preview: URL.createObjectURL(thumb) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Same as the server: photos and videos a house can hold, and the size of one upload (server cap 32 MB). */
export const MAX_PHOTOS_PER_HOUSE = 40;
const MAX_UPLOAD_BYTES = 30 * 1024 * 1024;

/** True when the items are too big to send in one go (mostly several videos). */
export function uploadTooBig(photos) {
  return photos.reduce((sum, p) => sum + p.full.size + p.thumb.size, 0) > MAX_UPLOAD_BYTES;
}

export function appendPhotos(form, photos) {
  photos.forEach((photo, i) => {
    const name = photo.kind === 'video' ? `video${i}.${photo.mime === 'video/mp4' ? 'mp4' : 'webm'}` : `photo${i}.jpg`;
    form.append(`photo${i}`, photo.full, name);
    form.append(`thumb${i}`, photo.thumb, `thumb${i}.jpg`);
  });
}
