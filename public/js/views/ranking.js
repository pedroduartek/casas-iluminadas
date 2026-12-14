// The contest ranking: every rated house in order, published when ratings close.
import { api, photoUrl } from '../api.js';
import { closingText, placeText, prizeTitle, sharePrize } from '../contest.js';
import { textFor } from '../season.js';
import { fill, h, icon, starsRow } from '../ui.js';

function row(contest, total, house) {
  return h(
    'li',
    { class: `ranking-row${house.place <= 3 ? ` podium podium-${house.place}` : ''}` },
    h('span', { class: 'ranking-place', 'aria-label': placeText(house.place), text: `${house.place}.º` }),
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
        house.address ? h('span', { class: 'muted', text: house.address }) : null,
      ),
    ),
    h(
      'button',
      {
        type: 'button',
        class: 'icon-button ranking-share',
        'aria-label': `Partilhar o ${placeText(house.place)}: ${house.title}`,
        title: 'Partilhar',
        onclick: () => sharePrize({ season: contest.season, year: contest.year, house, place: house.place, total }),
      },
      icon('share'),
    ),
  );
}

export function renderRanking(panel, { isCurrent }) {
  const heading = h('h1', { text: 'Ranking' });
  const body = h('div', {}, h('div', { class: 'sheet-loading' }, h('span', { class: 'spinner' }), 'A carregar…'));
  fill(panel, h('div', { class: 'sheet-head' }, heading), body);

  api
    .ranking()
    .then(({ contest, houses }) => {
      if (!isCurrent()) return;
      if (!contest) {
        fill(body, h('p', { class: 'notice', text: 'O ranking do concurso é publicado quando as avaliações fecharem.' }));
        return;
      }
      const t = textFor(contest.season);
      heading.textContent = `Ranking ${t.name} ${contest.year}`;
      if (!contest.closed) {
        fill(body, h('p', { class: 'notice', text: `O ranking é publicado quando as avaliações fecharem, a ${closingText(contest.closesAt)}. Até lá, avalia as tuas casas favoritas.` }));
        return;
      }
      if (!houses.length) {
        fill(body, h('p', { class: 'notice', text: 'Nenhuma casa foi avaliada este ano.' }));
        return;
      }
      fill(
        body,
        h('p', { class: 'ranking-lead', text: `As avaliações fecharam a ${closingText(contest.closesAt)}. ${prizeTitle(contest.season, contest.year)} é a primeira; aqui está o lugar de cada casa avaliada.` }),
        h('ol', { class: 'house-list ranking-list' }, houses.map((house) => row(contest, houses.length, house))),
        h('p', { class: 'muted ranking-foot', text: 'A ordem conta com a média e com o número de avaliações: uma casa com poucas avaliações precisa de mais votos para provar que é mesmo das melhores, por isso uma só avaliação de 5 estrelas não passa à frente de muitas de 4. Só entram as casas com pelo menos uma avaliação.' }),
      );
    })
    .catch((err) => {
      if (isCurrent()) fill(body, h('p', { class: 'notice', text: err.message }));
    });
}
