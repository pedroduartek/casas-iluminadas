import { pickMedia, reviewMedia, RULES_TEXT } from '../actions.js';
import { seasonText } from '../season.js';
import { api } from '../api.js';
import { appendPhotos } from '../images.js';
import { getMap, locate, refreshHouses } from '../map.js';
import { getTurnstileToken } from '../turnstile.js';
import { fill, h, icon, openDialog, toast } from '../ui.js';

const MIN_ZOOM = 16;
const MAX_PHOTOS = 5;

// The draft survives going back to the map to change the location.
let draft = null;

function freshDraft() {
  return { location: null, title: '', address: '', description: '', photos: [], consent: false };
}

export function renderAdd(panel, { navigate, close }) {
  if (!draft) draft = freshDraft();
  if (!draft.location) return pickLocation(panel, close);
  renderForm(panel, navigate, close);
  return () => undefined;
}

function pickLocation(panel, close) {
  panel.hidden = true;
  const picker = document.getElementById('picker');
  const map = getMap();
  picker.hidden = false;
  document.body.classList.add('picking');
  map.invalidateSize();

  const hint = document.getElementById('picker-hint');
  const confirm = document.getElementById('picker-confirm');
  const cancel = document.getElementById('picker-cancel');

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
    cleanup();
    renderForm(panel, null, close);
    panel.hidden = false;
  };
  const onCancel = () => {
    draft = null;
    close();
  };

  confirm.addEventListener('click', onConfirm);
  cancel.addEventListener('click', onCancel);
  map.on('zoomend', update);
  update();
  // Most houses are registered on the spot: start zoomed in on where the person is.
  locate({ zoom: 18, quiet: true });

  function cleanup() {
    picker.hidden = true;
    document.body.classList.remove('picking');
    confirm.removeEventListener('click', onConfirm);
    cancel.removeEventListener('click', onCancel);
    map.off('zoomend', update);
  }
  return cleanup;
}

function renderForm(panel, _navigate, close) {
  // Replace, not push: closing the next page must not land back on this form or the picker.
  const navigate = (path) => window.dispatchEvent(new CustomEvent('app:navigate', { detail: { path, replace: true } }));
  const field = (label, control, hint) =>
    h('label', { class: 'field' }, h('span', { class: 'field-label', text: label }), control, hint ? h('span', { class: 'hint', text: hint }) : null);

  const title = h('input', { type: 'text', name: 'title', required: true, minlength: 3, maxlength: 80, value: draft.title, placeholder: seasonText().titlePlaceholder });
  const address = h('input', { type: 'text', name: 'address', maxlength: 140, value: draft.address, autocomplete: 'off', placeholder: 'Rua e localidade (opcional)' });
  const description = h('textarea', { name: 'description', maxlength: 600, rows: 3, placeholder: seasonText().descriptionPlaceholder });
  description.value = draft.description;
  const honeypot = h('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', class: 'hp', 'aria-hidden': 'true' });
  const consent = h('input', { type: 'checkbox', name: 'consent', required: true, checked: draft.consent });
  const submit = h('button', { type: 'submit', class: 'button primary block-button', text: 'Publicar casa' });
  const photoGrid = h('div', { class: 'photo-grid' });

  const sync = () => {
    draft.title = title.value;
    draft.address = address.value;
    draft.description = description.value;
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

  const form = h(
    'form',
    { class: 'add-form', novalidate: true },
    h('div', { class: 'sheet-head' }, h('h1', { text: 'Registar uma casa' }), h('button', { type: 'button', class: 'icon-button close', 'aria-label': 'Fechar', onclick: () => { draft = null; close(); } }, icon('close'))),
    h(
      'div',
      { class: 'location-line' },
      icon('pin'),
      h('span', { text: 'Local marcado no mapa' }),
      h('button', {
        type: 'button',
        class: 'link-button',
        text: 'Alterar',
        onclick: () => {
          sync();
          draft.location = null;
          navigate('/nova');
        },
      }),
    ),
    field('Nome *', title, 'Um nome simpático. Não escrevas o nome dos moradores.'),
    field('Morada', address),
    field('Descrição', description),
    h('div', { class: 'field' }, h('span', { class: 'field-label', text: `Fotos e vídeos (até ${MAX_PHOTOS})` }), photoGrid),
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
    if (!consent.checked) {
      toast('Tens de aceitar as regras para publicar.', 'error');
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
      data.append('address', address.value);
      data.append('description', description.value);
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
