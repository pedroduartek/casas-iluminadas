import { pickMedia, reviewMedia, RULES_TEXT } from '../actions.js';
import { seasonText } from '../season.js';
import { api } from '../api.js';
import { appendPhotos, MAX_PHOTOS_PER_HOUSE, uploadTooBig } from '../images.js';
import { getMap, locate, refreshHouses } from '../map.js';
import { getTurnstileToken } from '../turnstile.js';
import { OFF_OPTIONS, ON_OPTIONS } from '../hours.js';
import { fill, h, icon, openDialog, toast } from '../ui.js';

const MIN_ZOOM = 16;
const MAX_PHOTOS = MAX_PHOTOS_PER_HOUSE;

// The draft survives opening the map to choose the place, and leaving the page.
let draft = null;
// Closes the map picker when it is open (set while picking).
let closePicker = null;

function freshDraft() {
  return { location: null, title: '', description: '', lightsOn: '', lightsOff: '', photos: [], consent: false };
}

export function renderAdd(panel, { navigate, close }) {
  if (!draft) draft = freshDraft();
  renderForm(panel, navigate, close);
  return () => closePicker?.();
}

/**
 * Shows the map to choose the house's place, starting where the person is (or on the place
 * already chosen). It has its own history entry, so the phone's back button returns to the form.
 */
function pickLocation(panel, done) {
  const picker = document.getElementById('picker');
  const map = getMap();
  const hint = document.getElementById('picker-hint');
  const confirm = document.getElementById('picker-confirm');
  const cancel = document.getElementById('picker-cancel');

  history.pushState({ fromApp: true, picker: true }, '', location.pathname);
  panel.hidden = true;
  picker.hidden = false;
  document.body.dataset.view = 'map';
  document.body.classList.add('picking');
  // The map ends where the confirm bar starts; it follows the bar's height (text can wrap).
  const bar = picker.querySelector('.picker-bar');
  const fit = () => {
    document.body.style.setProperty('--picker-h', `${bar.offsetHeight}px`);
    map.invalidateSize();
  };
  fit();
  const resize = new ResizeObserver(fit);
  resize.observe(bar);

  const update = () => {
    const precise = map.getZoom() >= MIN_ZOOM;
    hint.textContent = precise
      ? 'Move o mapa até o marcador ficar em cima da casa.'
      : 'Aproxima o mapa até veres a rua da casa.';
    confirm.textContent = precise ? 'Confirmar local' : 'Aproximar';
  };
  const onConfirm = () => {
    if (map.getZoom() < MIN_ZOOM) {
      map.setZoom(Math.max(MIN_ZOOM, map.getZoom() + 3));
      return;
    }
    const c = map.getCenter();
    draft.location = { lat: c.lat, lng: c.lng };
    done();
  };

  confirm.addEventListener('click', onConfirm);
  cancel.addEventListener('click', done);
  map.on('zoomend', update);
  update();
  if (draft.location) map.setView([draft.location.lat, draft.location.lng], 18, { animate: false });
  // Most houses are registered on the spot: start zoomed in on where the person is.
  else locate({ zoom: 18, quiet: true });

  closePicker = () => {
    closePicker = null;
    resize.disconnect();
    document.body.style.removeProperty('--picker-h');
    picker.hidden = true;
    document.body.classList.remove('picking');
    confirm.removeEventListener('click', onConfirm);
    cancel.removeEventListener('click', done);
    map.off('zoomend', update);
  };
}

function renderForm(panel, _navigate, close) {
  // Replace, not push: closing the next page must not land back on this form or the picker.
  const navigate = (path) => window.dispatchEvent(new CustomEvent('app:navigate', { detail: { path, replace: true } }));
  const field = (label, control, hint) =>
    h('label', { class: 'field' }, h('span', { class: 'field-label', text: label }), control, hint ? h('span', { class: 'hint', text: hint }) : null);

  const title = h('input', { type: 'text', name: 'title', required: true, minlength: 3, maxlength: 80, value: draft.title, placeholder: seasonText().titlePlaceholder });
  const description = h('textarea', { name: 'description', maxlength: 600, rows: 3, placeholder: seasonText().descriptionPlaceholder });
  description.value = draft.description;
  const timeSelect = (name, options, value, label) =>
    h('select', { name, 'aria-label': label }, options.map(([v, text]) => h('option', { value: v, text, selected: v === value })));
  const lightsOn = timeSelect('lightsOn', ON_OPTIONS, draft.lightsOn, 'Ligam');
  const lightsOff = timeSelect('lightsOff', OFF_OPTIONS, draft.lightsOff, 'Desligam');
  const honeypot = h('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', class: 'hp', 'aria-hidden': 'true' });
  const consent = h('input', { type: 'checkbox', name: 'consent', required: true, checked: draft.consent });
  const submit = h('button', { type: 'submit', class: 'button primary block-button', text: 'Publicar casa' });
  const photoGrid = h('div', { class: 'photo-grid' });

  const sync = () => {
    draft.title = title.value;
    draft.description = description.value;
    draft.lightsOn = lightsOn.value;
    draft.lightsOff = lightsOff.value;
    draft.consent = consent.checked;
  };

  const renderPhotos = () => {
    fill(photoGrid,
      ...draft.photos.map((photo, i) =>
        h(
          'div',
          { class: `photo-thumb${photo.kind === 'video' ? ' video' : ''}` },
          h('button', {
            type: 'button',
            class: 'photo-open',
            'aria-label': photo.kind === 'video' ? `Ver vídeo ${i + 1}` : `Ver foto ${i + 1}`,
            onclick: async () => {
              await reviewMedia(draft.photos, { start: i });
              renderPhotos();
            },
          }, h('img', { src: photo.preview, alt: '' })),
          h('button', {
            type: 'button',
            class: 'icon-button remove',
            'aria-label': `Remover foto ${i + 1}`,
            onclick: () => {
              URL.revokeObjectURL(photo.preview);
              draft.photos.splice(i, 1);
              renderPhotos();
            },
          }, icon('close')),
        ),
      ),
      draft.photos.length < MAX_PHOTOS
        ? h(
            'button',
            {
              type: 'button',
              class: 'photo-add',
              onclick: async () => {
                const picked = await pickMedia(MAX_PHOTOS - draft.photos.length);
                draft.photos.push(...picked);
                renderPhotos();
              },
            },
            icon('camera'),
            h('span', { text: 'Foto ou vídeo' }),
          )
        : null,
    );
  };
  renderPhotos();

  // Opening the map adds a history entry; going back (button or phone) redraws this form.
  const openMap = () => {
    sync();
    pickLocation(panel, () => history.back());
  };
  const locationControl = draft.location
    ? h(
        'div',
        { class: 'location-line' },
        icon('pin'),
        h('span', { text: 'Local marcado no mapa' }),
        h('button', { type: 'button', class: 'link-button', text: 'Alterar', onclick: openMap }),
      )
    : h('button', { type: 'button', class: 'button secondary block-button', onclick: openMap }, icon('pin'), 'Escolher no mapa');

  const form = h(
    'form',
    { class: 'add-form', novalidate: true },
    h('div', { class: 'sheet-head' }, h('h1', { text: 'Registar uma casa' }), h('button', { type: 'button', class: 'icon-button close', 'aria-label': 'Fechar', onclick: () => { draft = null; close(); } }, icon('close'))),
    field('Nome *', title, 'Um nome simpático. Não escrevas o nome dos moradores.'),
    h('div', { class: 'field' }, h('span', { class: 'field-label', text: 'Local *' }), locationControl),
    field('Descrição', description),
    h('div', { class: 'field' }, h('span', { class: 'field-label', text: 'A que horas ligam e desligam as luzes?' }),
      h('div', { class: 'hours-row' }, h('label', { class: 'hours-part' }, h('span', { text: 'Ligam' }), lightsOn), h('label', { class: 'hours-part' }, h('span', { text: 'Desligam' }), lightsOff)),
      h('span', { class: 'hint', text: 'Ajuda quem quer ir ver. Deixa “Não sei” se não tens a certeza.' })),
    h('div', { class: 'field' }, h('span', { class: 'field-label', text: 'Fotos e vídeos' }), photoGrid),
    honeypot,
    h('label', { class: 'consent' }, consent, h('span', { text: RULES_TEXT })),
    submit,
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    sync();
    if (title.value.trim().length < 3) {
      toast('Escreve um nome com pelo menos 3 letras.', 'error');
      title.focus();
      return;
    }
    if (!draft.location) {
      toast('Escolhe no mapa onde fica a casa.', 'error');
      openMap();
      return;
    }
    if (!consent.checked) {
      toast('Tens de aceitar as regras para publicar.', 'error');
      return;
    }
    if (uploadTooBig(draft.photos)) {
      toast('Os vídeos são demasiado grandes para enviar de uma vez. Publica com menos e junta o resto depois na página da casa.', 'error');
      return;
    }
    await send(false);
  });

  async function send(confirmNotDuplicate) {
    submit.disabled = true;
    submit.textContent = draft.photos.length ? 'A enviar…' : 'A publicar…';
    try {
      const turnstileToken = await getTurnstileToken('create_house');
      const data = new FormData();
      data.append('title', title.value);
      data.append('description', description.value);
      data.append('lightsOn', lightsOn.value);
      data.append('lightsOff', lightsOff.value);
      data.append('lat', String(draft.location.lat));
      data.append('lng', String(draft.location.lng));
      data.append('consent', 'yes');
      data.append('website', honeypot.value);
      data.append('turnstileToken', turnstileToken);
      if (confirmNotDuplicate) data.append('confirmNotDuplicate', 'yes');
      appendPhotos(data, draft.photos);
      const { id, pending } = await api.createHouse(data);
      draft.photos.forEach((p) => URL.revokeObjectURL(p.preview));
      draft = null;
      if (pending) {
        toast('Recebemos a casa. Fica visível depois de revista pela moderação.');
        navigate('/mapa');
        return;
      }
      toast('Casa publicada. Obrigado!');
      refreshHouses();
      navigate(`/casa/${id}`);
    } catch (err) {
      submit.disabled = false;
      submit.textContent = 'Publicar casa';
      if (err.code === 'duplicate' && err.details?.existing) {
        const choice = await duplicateDialog(err.details.existing);
        if (choice === 'open') {
          draft = null;
          navigate(`/casa/${err.details.existing.id}`);
        } else if (choice === 'other') {
          await send(true);
        }
        return;
      }
      toast(err.message, 'error');
      if (err.details?.field && form.elements[err.details.field]) form.elements[err.details.field].focus?.();
    }
  }

  fill(panel, form);
}

function duplicateDialog(existing) {
  return openDialog((close) =>
    h(
      'div',
      { class: 'dialog-body' },
      h('h2', { text: 'Esta casa já está no mapa?' }),
      h('p', {}, 'Já existe ', h('strong', { text: `“${existing.title}”` }), ' muito perto deste local. Podes juntar as tuas fotos a essa casa.'),
      h(
        'div',
        { class: 'button-column' },
        h('button', { type: 'button', class: 'button primary', text: 'Abrir essa casa', onclick: () => close('open') }),
        h('button', { type: 'button', class: 'button secondary', text: 'É outra casa, publicar', onclick: () => close('other') }),
        h('button', { type: 'button', class: 'link-button', text: 'Cancelar', onclick: () => close(null) }),
      ),
    ),
  );
}
