// Shared write actions: report dialog, photo picking, navigation links.
import { api } from './api.js';
import { cameraAvailable, openCamera, prepareGalleryVideo } from './camera.js';
import { preparePhoto } from './images.js';
import { getTurnstileToken } from './turnstile.js';
import { textFor } from './season.js';
import { fill, h, icon, openDialog, toast } from './ui.js';

const reasons = (season) => [
  ['inappropriate', 'Conteúdo impróprio ou ofensivo'],
  ['people', 'Mostra pessoas, matrículas ou o interior de uma casa'],
  ['not_seasonal', `Não tem ${textFor(season).decorations}`],
  ['wrong_location', 'Local errado ou casa repetida'],
  ['spam', 'Publicidade ou spam'],
  ['other', 'Sou o dono e quero que seja removida / outro motivo'],
];

const TYPE_LABEL = { house: 'esta casa', photo: 'esta foto', comment: 'este comentário' };

export async function reportDialog(type, id, season) {
  const answer = await openDialog((close) => {
    const details = h('textarea', {
      id: 'report-details',
      name: 'details',
      maxlength: 300,
      rows: 3,
      placeholder: 'Explica o que se passa. Se és o dono e queres ser contactado, podes deixar o teu email ou telefone.',
    });
    const form = h(
      'form',
      { class: 'dialog-body', method: 'dialog' },
      h('h2', { text: `Denunciar ${TYPE_LABEL[type]}` }),
      h('p', { class: 'muted', text: 'Depois de várias denúncias o conteúdo fica oculto até ser revisto.' }),
      h(
        'fieldset',
        { class: 'choices' },
        h('legend', { class: 'sr-only', text: 'Motivo' }),
        reasons(season).map(([value, label], i) =>
          h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'reason', value, required: i === 0 }), h('span', { text: label })),
        ),
      ),
      h('label', { class: 'field', for: 'report-details' }, h('span', { class: 'field-label', text: 'Detalhes (opcional)' })),
      details,
      h('p', { class: 'hint', text: 'Só a administração do site vê este texto.' }),
      h(
        'div',
        { class: 'button-row' },
        h('button', { type: 'button', class: 'button secondary', text: 'Cancelar', onclick: () => close(null) }),
        h('button', { type: 'submit', class: 'button danger', text: 'Denunciar' }),
      ),
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = new FormData(form).get('reason');
      if (value) close({ reason: String(value), details: details.value });
    });
    return form;
  });
  if (!answer) return false;
  try {
    const turnstileToken = await getTurnstileToken('report');
    await api.report({ type, id, reason: answer.reason, details: answer.details, turnstileToken });
    toast('Obrigado. A denúncia foi registada.');
    return true;
  } catch (err) {
    toast(err.message, 'error');
    return false;
  }
}

export const RULES_TEXT =
  'Confirmo que as fotos e vídeos são meus, mostram só a decoração exterior vista da rua, sem pessoas identificáveis nem matrículas, e que aceito as regras do site.';

/** Camera or gallery, photos and clips of up to 5 s. Resolves with the items, already resized. */
export async function pickMedia(max) {
  if (!cameraAvailable()) return pickPhotos(max);
  const choice = await openDialog((close) =>
    h(
      'div',
      { class: 'dialog-body' },
      h('h2', { text: 'Adicionar fotos ou vídeos' }),
      h(
        'div',
        { class: 'button-column' },
        h('button', { type: 'button', class: 'button primary', onclick: () => close('camera') }, icon('camera'), 'Tirar foto ou gravar vídeo'),
        h('button', { type: 'button', class: 'button secondary', onclick: () => close('gallery') }, 'Escolher da galeria'),
        h('button', { type: 'button', class: 'link-button', text: 'Cancelar', onclick: () => close(null) }),
      ),
    ),
  );
  if (choice === 'camera') return openCamera(max);
  if (choice === 'gallery') return pickPhotos(max);
  return [];
}

/**
 * Shows picked photos and clips large, with thumbnails to switch and a button to drop one.
 * Removes dropped items from `items` (and frees their previews). With `confirmLabel` it asks to
 * publish and resolves true or false; without, it is a viewer with a close button.
 */
export function reviewMedia(items, { start = 0, title = 'As tuas fotos', message = '', confirmLabel = '' } = {}) {
  const urls = new Map();
  const fullUrl = (item) => {
    if (!urls.has(item)) urls.set(item, URL.createObjectURL(item.full));
    return urls.get(item);
  };
  let index = Math.min(start, items.length - 1);

  return openDialog((close) => {
    const stage = h('div', { class: 'review-stage' });
    const strip = h('div', { class: 'review-strip' });
    const publish = confirmLabel
      ? h('button', { type: 'button', class: 'button primary', text: confirmLabel, onclick: () => close(true) })
      : null;

    const render = () => {
      if (items.length === 0) {
        close(false);
        return;
      }
      index = Math.min(index, items.length - 1);
      const item = items[index];
      const media = item.kind === 'video'
        ? h('video', { src: fullUrl(item), poster: item.preview, controls: true, playsinline: true, muted: true, loop: true, autoplay: true })
        : h('img', { src: fullUrl(item), alt: `Foto ${index + 1}` });
      fill(stage,
        media,
        h('button', {
          type: 'button',
          class: 'icon-button remove',
          'aria-label': item.kind === 'video' ? 'Remover este vídeo' : 'Remover esta foto',
          onclick: () => {
            const [gone] = items.splice(index, 1);
            if (urls.has(gone)) URL.revokeObjectURL(urls.get(gone));
            urls.delete(gone);
            URL.revokeObjectURL(gone.preview);
            render();
          },
        }, icon('close')),
      );
      fill(strip,
        ...(items.length > 1
          ? items.map((it, i) =>
              h('button', {
                type: 'button',
                class: `review-thumb${i === index ? ' current' : ''}${it.kind === 'video' ? ' video' : ''}`,
                'aria-label': `Ver ${it.kind === 'video' ? 'vídeo' : 'foto'} ${i + 1}`,
                'aria-pressed': String(i === index),
                onclick: () => {
                  index = i;
                  render();
                },
              }, h('img', { src: it.preview, alt: '' })))
          : []),
      );
    };
    render();

    return h(
      'div',
      { class: 'dialog-body review' },
      h('h2', { text: title }),
      stage,
      strip,
      message ? h('p', { class: 'review-note', text: message }) : null,
      h(
        'div',
        { class: 'button-row' },
        h('button', { type: 'button', class: 'button secondary', text: publish ? 'Cancelar' : 'Fechar', onclick: () => close(false) }),
        publish,
      ),
    );
  }).then((ok) => {
    urls.forEach((url) => URL.revokeObjectURL(url));
    return Boolean(ok) && items.length > 0;
  });
}

/** Lets the person pick photos and short clips from the gallery and returns them ready to upload. */
function pickPhotos(max) {
  return new Promise((resolve) => {
    // Kept in the document while open: iOS Safari ignores clicks on detached file inputs.
    const input = h('input', { type: 'file', accept: 'image/*,video/*', multiple: max > 1, class: 'sr-only', tabindex: '-1' });
    document.body.append(input);
    input.addEventListener('cancel', () => input.remove());
    input.addEventListener('change', async () => {
      input.remove();
      const files = [...(input.files ?? [])].slice(0, max);
      if (input.files && input.files.length > max) toast(`Só cabem mais ${max} fotos ou vídeos nesta casa.`);
      const photos = [];
      for (const file of files) {
        try {
          if (file.type.startsWith('video/')) {
            toast('A preparar o vídeo…');
            photos.push(await prepareGalleryVideo(file));
          } else {
            photos.push({ kind: 'photo', ...(await preparePhoto(file)) });
          }
        } catch (err) {
          toast(err.message, 'error');
        }
      }
      resolve(photos);
    });
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

function platform() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'apple';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

/**
 * One link that opens the person's own maps app on the house.
 * Android: a geo: link goes to the default maps app (or asks which one). iPhone: Apple Maps links
 * open the phone's maps app. Computer: Google Maps directions in a new tab.
 */
export function navigationLink(house) {
  const ll = `${house.lat},${house.lng}`;
  const p = platform();
  if (p === 'android') return { href: `geo:${ll}?q=${ll}(${encodeURIComponent(house.title)})`, sameTab: true };
  if (p === 'apple') return { href: `https://maps.apple.com/?daddr=${ll}`, sameTab: true };
  return { href: `https://www.google.com/maps/dir/?api=1&destination=${ll}`, sameTab: false };
}

export async function shareHouse(house) {
  const url = `${location.origin}/casa/${house.id}`;
  const data = { title: house.title, text: `${house.title}: ${textFor(house.season).decorations}`, url };
  try {
    if (navigator.share) {
      await navigator.share(data);
      return;
    }
    await navigator.clipboard.writeText(url);
    toast('Link copiado.');
  } catch (err) {
    if (err?.name !== 'AbortError') toast('Não foi possível partilhar.', 'error');
  }
}
