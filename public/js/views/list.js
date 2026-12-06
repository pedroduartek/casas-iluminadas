import { api, photoUrl } from '../api.js';
import { getMap, locate, onHousesChanged, state } from '../map.js';
import { distanceMeters, fill, formatDistance, h, icon, starsRow, storageGet, storageSet, toast } from '../ui.js';

// A page of its own: it loads the houses around the person (or around where the map last was),
// not the ones the hidden map happens to show.
const RADIUS_DEGREES = 0.5; // about 55 km north to south

export function renderList(panel) {
  let sort = storageGet('listSort', 'near');
  let houses = [];
  let loadedFrom = null;
  let loading = true;
  let controller = null;
  const listEl = h('ul', { class: 'house-list' });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Ordenar' });
  const heading = h('h1');

  const origin = () => state.user ?? (() => {
    const c = getMap().getCenter();
    return { lat: c.lat, lng: c.lng };
  })();

  const load = async () => {
    const from = origin();
    loadedFrom = { ...from, user: Boolean(state.user) };
    loading = true;
    render();
    controller?.abort();
    controller = new AbortController();
    const bbox = [
      Math.max(-180, from.lng - RADIUS_DEGREES * 1.3),
      Math.max(-90, from.lat - RADIUS_DEGREES),
      Math.min(180, from.lng + RADIUS_DEGREES * 1.3),
      Math.min(90, from.lat + RADIUS_DEGREES),
    ];
    try {
      houses = (await api.houses(bbox, controller.signal)).houses;
      loading = false;
      render();
    } catch (err) {
      if (err?.name === 'AbortError') return;
      loading = false;
      render();
      toast(err.message, 'error');
    }
  };

  const render = () => {
    heading.textContent = state.user ? 'Casas perto de ti' : 'Casas nesta zona';
    const from = loadedFrom ?? origin();
    const rows = houses.map((house) => ({ house, distance: distanceMeters(from, house) }));
    rows.sort((a, b) =>
      sort === 'top'
        ? (b.house.score ?? 0) - (a.house.score ?? 0) || b.house.ratingCount - a.house.ratingCount || a.distance - b.distance
        : a.distance - b.distance,
    );

    fill(chips,
      ...[
        ['near', 'Mais perto'],
        ['top', 'Mais bem avaliadas'],
      ].map(([value, label]) =>
        h('button', {
          type: 'button',
          class: sort === value ? 'chip on' : 'chip',
          'aria-pressed': String(sort === value),
          text: label,
          onclick: () => {
            sort = value;
            storageSet('listSort', sort);
            render();
          },
        }),
      ),
      state.user
        ? null
        : h('button', { type: 'button', class: 'chip', onclick: () => locate({ fly: false }) }, icon('navigate'), 'Usar a minha localização'),
    );

    if (loading && rows.length === 0) {
      fill(listEl, h('li', { class: 'sheet-loading' }, h('span', { class: 'spinner' }), 'A carregar…'));
      return;
    }
    if (rows.length === 0) {
      fill(listEl,
        h('li', { class: 'empty' }, h('p', { text: 'Ainda não há casas por perto.' }), h('a', { href: '/nova', 'data-link': true, class: 'button primary', text: 'Registar a primeira' })),
      );
      return;
    }
    fill(listEl,
      ...rows.slice(0, 200).map(({ house, distance }) =>
        h(
          'li',
          {},
          h(
            'a',
            { class: 'house-card', href: `/casa/${house.id}`, 'data-link': true },
            house.cover
              ? h('img', { src: photoUrl(house.cover, true), alt: '', loading: 'lazy', decoding: 'async', width: 88, height: 88 })
              : h('span', { class: 'thumb-placeholder' }, icon('house')),
            h(
              'span',
              { class: 'house-card-text' },
              h('strong', { text: house.title }),
              starsRow(house.rating, house.ratingCount),
              h('span', { class: 'muted', text: `${formatDistance(distance)} · ${house.photoCount} ${house.photoCount === 1 ? 'foto' : 'fotos'}` }),
            ),
          ),
        ),
      ),
    );
  };

  fill(panel, h('div', { class: 'sheet-head' }, heading), chips, listEl);
  load();
  // The location arriving (or changing a lot) reloads the list around it.
  const stop = onHousesChanged(() => {
    if (state.user && (!loadedFrom?.user || distanceMeters(loadedFrom, state.user) > 2000)) load();
  });
  return () => {
    stop();
    controller?.abort();
  };
}
