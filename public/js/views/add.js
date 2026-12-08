import { pickMedia, reviewMedia, RULES_TEXT } from '../actions.js';
import { seasonText } from '../season.js';
import { api } from '../api.js';
import { appendPhotos, MAX_PHOTOS_PER_HOUSE, uploadTooBig } from '../images.js';
import { getMap, locate, miniMap, placePinIcon, refreshHouses } from '../map.js';
import { getTurnstileToken } from '../turnstile.js';
import { OFF_OPTIONS, ON_OPTIONS } from '../hours.js';
import { fill, h, icon, openDialog, toast } from '../ui.js';

const MIN_ZOOM = 16;
const MAX_PHOTOS = MAX_PHOTOS_PER_HOUSE;

// The draft survives opening the map to choose the place, and leaving the page.
let draft = null;
// Closes the map picker when it is open (set while picking).
let closePicker = null;
// The small map that shows the chosen place in the form.
let shownMap = null;

function freshDraft() {
  // place: the address shown for location (null while looking it up); searched: the address result the
  // map was opened on; searching: the address search is open.
  return { location: null, place: '', searched: null, searching: false, title: '', description: '', lightsOn: '', lightsOff: '', photos: [], consent: false };
}

export function renderAdd(panel, { navigate, close }) {
  if (!draft) draft = freshDraft();
  renderForm(panel, navigate, close);
  return () => {
    closePicker?.();
    shownMap?.remove();
    shownMap = null;
  };
}

/**
 * Shows the map to choose the house's place, with a pin the person taps or drags onto the house.
 * It starts on the place already chosen, on a searched address (start), or where the person is
 * (useGps). It has its own history entry, so the phone's back button returns to the form.
 */
function pickLocation(panel, done, { start = null, useGps = false } = {}) {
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

  const first = draft.location ?? start;
  if (first) map.setView([first.lat, first.lng], 18, { animate: false });
  const pin = L.marker(first ? [first.lat, first.lng] : map.getCenter(), {
    icon: placePinIcon(),
    draggable: true,
    autoPan: true,
    keyboard: false,
    zIndexOffset: 1000,
  }).addTo(map);
  // Once the person has put the pin somewhere, a late GPS fix no longer moves it.
  let placed = !!first;

  const update = () => {
    const precise = map.getZoom() >= MIN_ZOOM;
    hint.textContent = precise
      ? 'Toca na casa no mapa para pôr o marcador em cima dela. Também o podes arrastar.'
      : 'Aproxima o mapa até veres a rua da casa, ou toca perto dela.';
    confirm.textContent = precise ? 'Confirmar local' : 'Aproximar';
  };
  const onTap = (event) => {
    placed = true;
    pin.setLatLng(event.latlng);
    // Far out, a tap also zooms in on that spot so the next tap can hit the house itself.
    if (map.getZoom() < MIN_ZOOM) map.flyTo(event.latlng, Math.min(18, Math.max(MIN_ZOOM, map.getZoom() + 3)), { duration: 0.6 });
  };
  const onDrag = () => {
    placed = true;
  };
  const onConfirm = () => {
    if (map.getZoom() < MIN_ZOOM) {
      map.setView(pin.getLatLng(), Math.max(MIN_ZOOM, map.getZoom() + 3));
      return;
    }
    const p = pin.getLatLng();
    draft.location = { lat: p.lat, lng: p.lng };
    done();
  };

  confirm.addEventListener('click', onConfirm);
  cancel.addEventListener('click', done);
  map.on('zoomend', update);
  map.on('click', onTap);
  pin.on('dragend', onDrag);
  update();
  if (!first) {
    // "Estou à porta da casa" explains a blocked location; otherwise ask quietly.
    locate({ zoom: 18, quiet: !useGps }).then((here) => {
      if (here && !placed && closePicker) pin.setLatLng([here.lat, here.lng]);
    });
  }

  closePicker = () => {
    closePicker = null;
    resize.disconnect();
    document.body.style.removeProperty('--picker-h');
    picker.hidden = true;
    document.body.classList.remove('picking');
    confirm.removeEventListener('click', onConfirm);
    cancel.removeEventListener('click', done);
    map.off('zoomend', update);
    map.off('click', onTap);
    pin.remove();
  };
}

/** "Rua X, Localidade" for the chosen place: the searched address when the pin stayed on it. */
async function describeLocation() {
  const point = draft.location;
  if (!point) return;
  const searched = draft.searched;
  if (searched && searched.lat === point.lat && searched.lng === point.lng) {
    draft.place = searched.label;
  } else {
    draft.place = null;
    try {
      const { place } = await api.place(point);
      if (draft?.location !== point) return; // changed again meanwhile
      draft.place = place || '';
    } catch {
      if (draft?.location !== point) return;
      draft.place = '';
    }
  }
  const line = document.getElementById('location-place');
  if (line) line.textContent = placeText();
}

function placeText() {
  if (draft.place === null) return 'A procurar a morada…';
  return draft.place || 'Local marcado no mapa';
}

/** The address search shown in the form: results open the map on that spot. */
function addressSearch(onPick, onMap) {
  const input = h('input', {
    type: 'search',
    id: 'address-query',
    enterkeyhint: 'search',
    autocomplete: 'street-address',
    maxlength: 120,
    placeholder: 'Ex.: Rua da Juventude 12, Fernão Ferro',
  });
  const go = h('button', { type: 'button', class: 'button primary', text: 'Procurar' });
  const results = h('div', { class: 'address-results', 'aria-live': 'polite' });
  const run = async () => {
    const query = input.value.trim();
    if (query.length < 3) {
      toast('Escreve a rua e a localidade.', 'error');
      input.focus();
      return;
    }
    go.disabled = true;
    fill(results, h('p', { class: 'muted', text: 'A procurar…' }));
    try {
      const { results: found } = await api.places(query);
      fill(
        results,
        found.length
          ? h('p', { class: 'hint', text: 'Escolhe a morada certa:' })
          : h('p', { class: 'muted', text: 'Não encontrámos essa morada. Tenta só a rua e a localidade, ou escolhe no mapa.' }),
        found.map((place) =>
          h('button', { type: 'button', class: 'address-result', onclick: () => onPick(place) }, icon('pin'), h('span', { text: place.label })),
        ),
      );
    } catch (err) {
      fill(results, h('p', { class: 'muted', text: err.message }));
    } finally {
      go.disabled = false;
    }
  };
  go.addEventListener('click', run);
  // Inside the form, Enter would submit the house: search instead.
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      run();
    }
  });
  return h(
    'div',
    { class: 'address-search' },
    h('label', { class: 'sr-only', for: 'address-query', text: 'Morada da casa' }),
    h('div', { class: 'address-row' }, input, go),
    results,
    h('button', { type: 'button', class: 'link-button', text: 'Não encontro, prefiro escolher no mapa', onclick: onMap }),
  );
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
  const openMap = (options) => {
    sync();
    const before = draft.location;
    pickLocation(panel, () => {
      if (draft.location !== before) describeLocation();
      history.back();
    }, options);
  };
  const startSearch = () => {
    sync();
    draft.searching = true;
    renderForm(panel, _navigate, close);
    document.getElementById('address-query')?.focus();
  };
  const pickSearched = (place) => {
    draft.searched = place;
    // The pin starts exactly on the result: kept there, its label is the address shown.
    openMap({ start: { lat: place.lat, lng: place.lng } });
  };
  const mapBox = h('div', { class: 'location-map', 'aria-hidden': 'true' });
  let locationControl;
  if (draft.location) {
    locationControl = h(
      'div',
      { class: 'location-card' },
      h(
        'div',
        { class: 'location-line' },
        icon('pin'),
        h('span', { id: 'location-place', text: placeText() }),
        h('button', { type: 'button', class: 'link-button', text: 'Alterar', onclick: () => openMap() }),
      ),
      mapBox,
      h('p', { class: 'hint', text: 'Confirma que o marcador está em cima da casa certa.' }),
    );
  } else if (draft.searching) {
    locationControl = addressSearch(pickSearched, () => openMap());
  } else {
    locationControl = h(
      'div',
      { class: 'button-column' },
      h('button', { type: 'button', class: 'button secondary block-button', onclick: () => openMap({ useGps: true }) }, icon('locate'), 'Estou à porta da casa'),
      h('button', { type: 'button', class: 'button secondary block-button', onclick: startSearch }, icon('search'), 'Procurar pela morada'),
    );
  }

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
      toast('Diz-nos onde fica a casa: estás à porta dela, ou procura pela morada.', 'error');
      panel.querySelector('.button-column button, #address-query')?.focus();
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

  shownMap?.remove();
  shownMap = null;
  fill(panel, form);
  if (draft.location) {
    shownMap = miniMap(mapBox, draft.location);
    // The form may only now have its final size.
    requestAnimationFrame(() => shownMap?.invalidateSize());
  }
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
