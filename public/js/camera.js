// The site's own camera: photos and clips of up to 5 seconds, without leaving the page.
// Clips are recorded without sound and carry no location: the browser adds none to them.
import { preparePhoto } from './images.js';
import { fill, h, icon, toast } from './ui.js';

export const MAX_VIDEO_SECONDS = 5;
const MAX_VIDEO_BYTES = 6 * 1024 * 1024;
const VIDEO_TYPES = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

export function cameraAvailable() {
  return Boolean(navigator.mediaDevices?.getUserMedia) && window.isSecureContext;
}

function videoType() {
  if (typeof MediaRecorder === 'undefined') return null;
  return VIDEO_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
}

function grabFrame(video) {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d').drawImage(video, 0, 0);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(new File([blob], 'camera.jpg', { type: 'image/jpeg' })) : reject(new Error('Não foi possível tirar a foto.'))),
      'image/jpeg',
      0.92,
    ),
  );
}

const GALLERY_MAX_SIDE = 1280;

/**
 * A clip from the gallery, re-recorded in the page like the camera's own clips: that drops the
 * sound and any location data and keeps it small. Takes as long as the clip plays (at most 5 s).
 */
export async function prepareGalleryVideo(file) {
  const recordType = videoType();
  if (!recordType) throw new Error('Este browser não consegue preparar vídeos. Usa a câmara do site.');
  const url = URL.createObjectURL(file);
  const video = h('video', { muted: true, playsinline: true, preload: 'auto' });
  video.muted = true;
  video.src = url;
  try {
    await new Promise((resolve, reject) => {
      video.addEventListener('loadeddata', resolve, { once: true });
      video.addEventListener('error', () => reject(new Error('Não foi possível abrir este vídeo.')), { once: true });
    });
    if (Number.isFinite(video.duration) && video.duration > MAX_VIDEO_SECONDS + 0.5) {
      throw new Error(`O vídeo pode ter no máximo ${MAX_VIDEO_SECONDS} segundos (este tem ${Math.round(video.duration)} s).`);
    }
    const scale = Math.min(1, GALLERY_MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    const draw = () => ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    draw();
    const snapshot = () =>
      new Promise((resolve, reject) =>
        canvas.toBlob((blob) => (blob ? resolve(new File([blob], 'video.jpg', { type: 'image/jpeg' })) : reject(new Error('Não foi possível abrir este vídeo.'))), 'image/jpeg', 0.92),
      );
    // Phones often draw black before the first frame is decoded: take the poster ~1 s into the clip.
    const posterAt = Math.min(1, (Number.isFinite(video.duration) ? video.duration : MAX_VIDEO_SECONDS) / 3);
    let posterFrame = null;

    const chunks = [];
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: recordType, videoBitsPerSecond: 2_500_000 });
    recorder.addEventListener('dataavailable', (event) => event.data.size && chunks.push(event.data));
    const stopped = new Promise((resolve) => recorder.addEventListener('stop', resolve, { once: true }));
    let drawing = true;
    const loop = () => {
      if (!drawing) return;
      draw();
      if (!posterFrame && video.currentTime >= posterAt) posterFrame = snapshot();
      requestAnimationFrame(loop);
    };
    const stop = () => {
      drawing = false;
      if (recorder.state === 'recording') recorder.stop();
    };
    video.addEventListener('ended', stop, { once: true });
    const limit = setTimeout(stop, MAX_VIDEO_SECONDS * 1000);
    recorder.start();
    await video.play();
    loop();
    await stopped;
    clearTimeout(limit);
    video.pause();
    const poster = await preparePhoto(await (posterFrame ?? snapshot()));
    URL.revokeObjectURL(poster.preview);

    const mime = recordType.split(';')[0];
    const clip = new Blob(chunks, { type: mime });
    if (clip.size === 0) throw new Error('Não foi possível preparar o vídeo.');
    if (clip.size > MAX_VIDEO_BYTES) throw new Error('O vídeo ficou demasiado grande.');
    return { kind: 'video', mime, full: clip, thumb: poster.thumb, preview: URL.createObjectURL(poster.thumb) };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** Opens the camera full screen. Resolves with the photos and clips taken (at most `max`). */
export async function openCamera(max) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    });
  } catch (err) {
    toast(
      err?.name === 'NotAllowedError' ? 'Não deste autorização para usar a câmara.' : 'Não foi possível abrir a câmara.',
      'error',
    );
    return [];
  }

  const recordType = videoType();
  const items = [];
  let mode = 'photo';
  let recorder = null;
  let busy = false;

  const preview = h('video', { class: 'camera-preview', autoplay: true, muted: true, playsinline: true });
  preview.muted = true;
  preview.srcObject = stream;
  const counter = h('span', { class: 'camera-counter' });
  const timer = h('span', { class: 'camera-timer', hidden: true });
  const shots = h('div', { class: 'camera-shots' });
  const shutter = h('button', { type: 'button', class: 'camera-shutter', 'aria-label': 'Tirar foto' });
  const done = h('button', { type: 'button', class: 'button primary camera-done' });
  const modeButtons = {
    photo: h('button', { type: 'button', class: 'camera-mode', text: 'Foto' }),
    video: recordType ? h('button', { type: 'button', class: 'camera-mode', text: `Vídeo (${MAX_VIDEO_SECONDS} s)` }) : null,
  };
  const overlay = h(
    'div',
    { class: 'camera', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Câmara' },
    preview,
    h('div', { class: 'camera-top' }, h('button', { type: 'button', class: 'icon-button camera-close', 'aria-label': 'Fechar câmara', onclick: () => finish() }, icon('close')), counter, timer),
    h(
      'div',
      { class: 'camera-bottom' },
      shots,
      h('div', { class: 'camera-modes' }, modeButtons.photo, modeButtons.video),
      h('div', { class: 'camera-controls' }, h('span'), shutter, done),
    ),
  );

  const refresh = () => {
    counter.textContent = `${items.length} / ${max}`;
    done.textContent = items.length ? 'Concluir' : 'Cancelar';
    shutter.disabled = busy || (items.length >= max && !recorder);
    shutter.classList.toggle('video', mode === 'video');
    shutter.classList.toggle('recording', Boolean(recorder));
    shutter.setAttribute('aria-label', mode === 'video' ? (recorder ? 'Parar gravação' : 'Gravar vídeo') : 'Tirar foto');
    for (const [name, button] of Object.entries(modeButtons)) {
      if (!button) continue;
      button.classList.toggle('active', name === mode);
      button.disabled = Boolean(recorder);
    }
    fill(shots, items.map((item) => h('span', { class: `camera-shot${item.kind === 'video' ? ' video' : ''}` }, h('img', { src: item.preview, alt: '' }))));
  };

  const add = (item) => {
    items.push(item);
    refresh();
    if (items.length >= max) finish();
  };

  async function takePhoto() {
    busy = true;
    refresh();
    try {
      add({ kind: 'photo', ...(await preparePhoto(await grabFrame(preview))) });
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      busy = false;
      refresh();
    }
  }

  async function startRecording() {
    let poster;
    try {
      // The first frame becomes the clip's thumbnail.
      poster = await preparePhoto(await grabFrame(preview));
    } catch (err) {
      toast(err.message, 'error');
      return;
    }
    URL.revokeObjectURL(poster.preview);
    const chunks = [];
    const started = Date.now();
    recorder = new MediaRecorder(stream, { mimeType: recordType, videoBitsPerSecond: 2_500_000 });
    recorder.addEventListener('dataavailable', (event) => event.data.size && chunks.push(event.data));
    recorder.addEventListener('stop', () => {
      clearInterval(tick);
      clearTimeout(limit);
      timer.hidden = true;
      recorder = null;
      // Closed while recording: the clip is dropped.
      if (finished) return;
      const mime = recordType.split(';')[0];
      const clip = new Blob(chunks, { type: mime });
      if (clip.size === 0) toast('Não foi possível gravar o vídeo.', 'error');
      else if (clip.size > MAX_VIDEO_BYTES) toast('O vídeo ficou demasiado grande. Experimenta outra vez.', 'error');
      else add({ kind: 'video', mime, full: clip, thumb: poster.thumb, preview: URL.createObjectURL(poster.thumb) });
      refresh();
    });
    const tick = setInterval(() => {
      timer.textContent = `0:0${Math.max(0, MAX_VIDEO_SECONDS - Math.floor((Date.now() - started) / 1000))}`;
    }, 200);
    const limit = setTimeout(() => recorder?.state === 'recording' && recorder.stop(), MAX_VIDEO_SECONDS * 1000);
    timer.textContent = `0:0${MAX_VIDEO_SECONDS}`;
    timer.hidden = false;
    recorder.start();
    refresh();
  }

  shutter.addEventListener('click', () => {
    if (mode === 'photo') takePhoto();
    else if (recorder) recorder.stop();
    else startRecording();
  });
  modeButtons.photo.addEventListener('click', () => ((mode = 'photo'), refresh()));
  modeButtons.video?.addEventListener('click', () => ((mode = 'video'), refresh()));
  done.addEventListener('click', () => finish());

  let resolveItems;
  const result = new Promise((resolve) => (resolveItems = resolve));
  let finished = false;
  function finish() {
    if (finished) return;
    finished = true;
    if (recorder?.state === 'recording') recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    resolveItems(items);
  }
  const onKey = (event) => event.key === 'Escape' && finish();
  document.addEventListener('keydown', onKey);

  document.body.append(overlay);
  refresh();
  return result;
}
