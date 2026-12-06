import { photoUrl } from '../api.js';
import { getMap, locate, onHousesChanged, state } from '../map.js';
import { distanceMeters, fill, formatDistance, h, icon, starsRow, storageGet, storageSet } from '../ui.js';

export function renderList(panel, { navigate, close }) {
  let sort = storageGet('listSort', 'near');
  const listEl = h('ul', { class: 'house-list' });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Ordenar' });

  const render = () => {
    const origin = state.user ?? (() => {
      const c = getMap().getCenter();
      return { lat: c.lat, lng: c.lng };
    })();
    const houses = [...state.houses.values()].map((house) => ({ house, distance: distanceMeters(origin, house) }));
    houses.sort((a, b) =>
      sort === 'top'
        ? (b.house.score ?? 0) - (a.house.score ?? 0) || b.house.ratingCount - a.house.ratingCount || a.distance - b.distance
        : a.distance - b.distance,
    );

    fill(chips,
      ...[
        ['near', state.user ? 'Mais perto de mim' : 'Mais perto do centro do mapa'],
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
        : h('button', { type: 'button', class: 'chip', onclick: () => locate({ fly: true }) }, icon('navigate'), 'Usar a minha localização'),
    );

    if (houses.length === 0) {
      fill(listEl,
        h('li', { class: 'empty' }, h('p', { text: 'Ainda não há casas nesta zona do mapa.' }), h('a', { href: '/nova', 'data-link': true, class: 'button primary', text: 'Registar a primeira' })),
      );
      return;
    }
    fill(listEl,
      ...houses.slice(0, 200).map(({ house, distance }) =>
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

  fill(panel,
    h('div', { class: 'sheet-head' }, h('h1', { text: 'Casas nesta zona' }), h('button', { type: 'button', class: 'icon-button close', 'aria-label': 'Fechar', onclick: close }, icon('close'))),
    chips,
    listEl,
  );
  render();
  return onHousesChanged(render);
}
