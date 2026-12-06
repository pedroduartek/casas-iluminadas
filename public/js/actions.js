// Shared write actions: report dialog, photo picking, navigation links.
import { api } from './api.js';
import { preparePhoto } from './images.js';
import { getTurnstileToken } from './turnstile.js';
import { textFor } from './season.js';
import { h, openDialog, toast } from './ui.js';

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
  const reason = await openDialog((close) => {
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
      if (value) close(String(value));
    });
    return form;
  });
  if (!reason) return false;
  try {
    const turnstileToken = await getTurnstileToken('report');
    await api.report({ type, id, reason, turnstileToken });
    toast('Obrigado. A denúncia foi registada.');
    return true;
  } catch (err) {
    toast(err.message, 'error');
    return false;
  }
}

export const RULES_TEXT =
  'Confirmo que as fotos são minhas, mostram só a decoração exterior vista da rua, sem pessoas identificáveis nem matrículas, e que aceito as regras do site.';

/** Lets the person pick photos and returns them already resized. */
export function pickPhotos(max) {
  return new Promise((resolve) => {
    // Kept in the document while open: iOS Safari ignores clicks on detached file inputs.
    const input = h('input', { type: 'file', accept: 'image/*', multiple: max > 1, class: 'sr-only', tabindex: '-1' });
    document.body.append(input);
    input.addEventListener('cancel', () => input.remove());
    input.addEventListener('change', async () => {
      input.remove();
      const files = [...(input.files ?? [])].slice(0, max);
      if (input.files && input.files.length > max) toast(`Só podes escolher ${max} fotos de cada vez.`);
      const photos = [];
      for (const file of files) {
        try {
          photos.push(await preparePhoto(file));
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

export function navigationLinks(house) {
  const ll = `${house.lat},${house.lng}`;
  const links = [
    { label: 'Google Maps', href: `https://www.google.com/maps/dir/?api=1&destination=${ll}` },
    { label: 'Waze', href: `https://waze.com/ul?ll=${ll}&navigate=yes` },
  ];
  const p = platform();
  if (p === 'apple') links.push({ label: 'Mapas', href: `https://maps.apple.com/?daddr=${ll}` });
  else if (p === 'android') {
    links.push({ label: 'Outra app', href: `geo:${ll}?q=${ll}(${encodeURIComponent(house.title)})`, sameTab: true });
  } else links.push({ label: 'OpenStreetMap', href: `https://www.openstreetmap.org/directions?to=${ll}` });
  return links;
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
