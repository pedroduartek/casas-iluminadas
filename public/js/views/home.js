// The front page: what the site is, the best rated houses, and the rules.
import { api, photoUrl } from '../api.js';
import { seasonText } from '../season.js';
import { fill, h, icon, starsRow } from '../ui.js';

const external = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer', text });

function houseCard(house) {
  return h(
    'a',
    { class: 'feature-card', href: `/casa/${house.id}`, 'data-link': true },
    house.cover
      ? h('img', { src: photoUrl(house.cover, true), alt: '', loading: 'lazy', decoding: 'async' })
      : h('span', { class: 'feature-placeholder' }, icon('house')),
    h(
      'span',
      { class: 'feature-text' },
      h('strong', { text: house.title }),
      house.ratingCount ? starsRow(house.rating, house.ratingCount) : h('span', { class: 'muted', text: 'Ainda sem avaliações' }),
      house.address ? h('span', { class: 'muted feature-address', text: house.address }) : null,
    ),
  );
}

function featured(data) {
  if (!data) return h('div', { class: 'feature-row loading', 'aria-hidden': 'true' }, [1, 2, 3].map(() => h('span', { class: 'feature-card skeleton' })));
  if (data.total === 0) {
    return h(
      'div',
      { class: 'home-empty' },
      icon('house', 'icon home-empty-icon'),
      h('h3', { text: 'O mapa ainda está à espera da primeira casa' }),
      h('p', { text: 'Conheces uma casa com uma decoração de fazer parar o trânsito? Põe-na no mapa: demora um minuto e não precisas de conta.' }),
      h('a', { href: '/nova', 'data-link': true, class: 'button primary' }, icon('camera'), 'Registar a primeira casa'),
    );
  }
  if (data.topRated.length === 0) {
    return h(
      'div',
      {},
      h('p', { class: 'home-note', text: 'Ainda ninguém avaliou. Visita uma casa, vê as luzes e dá-lhe estrelas: as mais bem avaliadas aparecem aqui.' }),
      h('h3', { class: 'home-subtitle', text: 'Acabadas de chegar' }),
      h('div', { class: 'feature-row' }, data.recent.map(houseCard)),
    );
  }
  return h('div', { class: 'feature-row' }, data.topRated.map(houseCard));
}

export function renderHome(panel, { config, isCurrent }) {
  const t = seasonText();
  const contact = config?.contactEmail;
  const featuredSlot = h('div', { class: 'home-featured' });
  const countSlot = h('p', { class: 'home-count' });

  fill(panel,
    h(
      'section',
      { class: 'home-hero' },
      h('img', { class: 'home-logo', src: t.icon, alt: '', width: 72, height: 72 }),
      h('h1', { text: t.brand }),
      h('p', { class: 'home-lead', text: t.heroLead }),
      countSlot,
      h(
        'div',
        { class: 'home-actions' },
        h('a', { href: '/mapa', 'data-link': true, class: 'button primary' }, icon('pin'), 'Ver o mapa'),
        h('a', { href: '/nova', 'data-link': true, class: 'button secondary' }, icon('camera'), 'Registar uma casa'),
      ),
    ),
    h('section', { class: 'home-section' }, h('h2', { text: 'As mais bem avaliadas' }), featuredSlot),
    h(
      'section',
      { class: 'home-section' },
      h('h2', { text: 'Como funciona' }),
      h(
        'ol',
        { class: 'home-steps' },
        h('li', {}, icon('pin'), h('strong', { text: 'Descobre' }), h('span', { text: 'Vê no mapa ou na lista as casas decoradas perto de ti.' })),
        h('li', {}, icon('navigate'), h('strong', { text: 'Vai lá' }), h('span', { text: 'Abre o caminho no Google Maps, no Waze ou na app de mapas do telemóvel.' })),
        h('li', {}, icon('star'), h('strong', { text: 'Partilha' }), h('span', { text: 'Tira fotos e vídeos, avalia e comenta. Sem conta, sem registo.' })),
      ),
    ),
    h(
      'section',
      { class: 'home-section home-info' },
      h(
        'details',
        {},
        h('summary', { text: 'Regras' }),
        h(
          'ul',
          {},
          h('li', { text: 'Publica só o exterior das casas, visto da rua ou de um espaço público.' }),
          h('li', { text: 'Nada de pessoas identificáveis, matrículas, o interior das casas ou nomes de moradores.' }),
          h('li', { text: 'Respeita os vizinhos: não entres em propriedade privada, não bloqueies garagens e evita barulho à noite.' }),
          h('li', { text: 'Sem publicidade, links, contactos ou redes sociais nos textos.' }),
          h('li', { text: 'Não podes avaliar a casa que registaste. Para travar batota, algumas publicações e avaliações ficam à espera de revisão antes de contarem.' }),
          h('li', { text: 'Se algo não cumprir as regras, usa o botão Denunciar. Depois de várias denúncias o conteúdo fica oculto até ser revisto.' }),
        ),
      ),
      h(
        'details',
        {},
        h('summary', { text: 'É a tua casa?' }),
        h('p', {}, 'Se a tua casa aparece aqui e preferes que não apareça, abre-a no mapa, carrega em Denunciar e escolhe “Sou o dono e quero que seja removida”.', contact ? [' Também podes escrever para ', h('a', { href: `mailto:${contact}`, text: contact }), '.'] : null),
      ),
      h(
        'details',
        {},
        h('summary', { text: 'Privacidade' }),
        h(
          'ul',
          {},
          h('li', { text: 'Não há contas, cookies de rastreio nem publicidade.' }),
          h('li', { text: 'As fotos são reduzidas no teu telemóvel e o servidor apaga os metadados (como a localização GPS de onde a foto foi tirada) antes de as guardar. Os vídeos são gravados no site, sem som e sem localização.' }),
          h('li', { text: 'Para travar abusos guardamos apenas uma impressão cifrada e irreversível do endereço de rede de quem publica, nunca o endereço em si.' }),
          h('li', { text: 'A tua localização só é usada no teu telemóvel, para centrar o mapa e ordenar a lista. Nunca é guardada.' }),
          h('li', {}, 'A proteção contra robôs é feita pelo ', external('https://www.cloudflare.com/privacypolicy/', 'Cloudflare Turnstile'), ' e o mapa usa ', external('https://www.openstreetmap.org/copyright', 'OpenStreetMap'), '.'),
        ),
      ),
    ),
    h('footer', { class: 'home-footer muted' }, 'Feito por ', external('https://github.com/pedroduartek', 'pedroduartek')),
  );

  fill(featuredSlot, featured(null));
  api
    .featured()
    .then((data) => {
      if (!isCurrent()) return;
      fill(featuredSlot, featured(data));
      if (data.total > 0) countSlot.textContent = data.total === 1 ? '1 casa no mapa' : `${data.total} casas no mapa`;
    })
    .catch(() => {
      if (!isCurrent()) return;
      fill(featuredSlot, h('p', { class: 'home-note', text: 'Não foi possível carregar as casas. Abre o mapa para as veres.' }));
    });
}
