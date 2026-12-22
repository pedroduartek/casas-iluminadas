// The front page: what the site is, the best rated houses, and the rules.
import { api, photoUrl } from '../api.js';
import { season, seasonText } from '../season.js';
import { pumpkinSvg, treeSvg } from '../pins.js';
import { fill, h, icon, starsRow } from '../ui.js';
import { closingText, everySecond, prizeTitle, sharePrize, timeLeft } from '../contest.js';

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

const SVG_NS = 'http://www.w3.org/2000/svg';

/** A map pin drawn at a given decoration level, the same picture as on the map. */
function levelPin(level) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '-1 -2 26 26');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = season() === 'halloween' ? pumpkinSvg(level) : treeSvg(level);
  return h('figure', { class: `pin pin-level-${level} level-demo` }, svg, h('figcaption', { text: `Nível ${level}` }));
}

// How a house's pin goes up a level. Same rules as decorationLevel in pins.js.
function levelsSection(t) {
  return h(
    'section',
    { class: 'home-section home-levels' },
    h('h2', { text: t.levelsTitle }),
    h('p', { class: 'home-levels-lead', text: t.levelsLead }),
    h('div', { class: 'level-row' }, [1, 4, 7, 10].map(levelPin)),
    h(
      'ul',
      { class: 'home-steps' },
      h('li', {}, icon('star'), h('strong', { text: 'Avalia' }), h('span', { text: 'As estrelas são o que mais conta, e boas notas contam mais.' })),
      h('li', {}, icon('comment'), h('strong', { text: 'Comenta' }), h('span', { text: 'Cada comentário ajuda a casa a subir.' })),
      h('li', {}, icon('share'), h('strong', { text: 'Partilha' }), h('span', { text: 'Envia a casa a amigos e família para a irem ver.' })),
    ),
  );
}

// The best rated houses, or the newest while nobody has rated yet. Nothing while there are no houses.
function featured(data) {
  const [title, houses] = data.topRated.length ? ['As mais bem avaliadas', data.topRated] : ['Acabadas de chegar', data.recent];
  if (!houses.length) return null;
  return [h('h2', { text: title }), h('div', { class: 'feature-row' }, houses.map(houseCard))];
}

// Before the close: the countdown. After it: the winner, ready to share.
function contestSection(contest, isCurrent) {
  if (!contest) return null;
  const t = seasonText();
  if (!contest.closed) {
    const clock = h('p', { class: 'contest-clock', role: 'timer' });
    everySecond(contest.closesAt, () => (clock.textContent = timeLeft(contest.closesAt)), () => isCurrent() && clock.isConnected);
    return h(
      'section',
      { class: 'home-section contest' },
      h('p', { class: 'contest-kicker', text: `Concurso ${contest.year}` }),
      h('h2', { text: `Quem será ${t.prize.charAt(0).toLowerCase()}${t.prize.slice(1)} de ${contest.year}?` }),
      h('p', { class: 'contest-label', text: 'Faltam' }),
      clock,
      h('p', { class: 'contest-lead', text: t.contestLead }),
      h('p', { class: 'muted contest-when', text: `As avaliações fecham a ${closingText(contest.closesAt)}.` }),
    );
  }
  const w = contest.winner;
  if (!w) return null;
  return h(
    'section',
    { class: 'home-section contest contest-winner' },
    h('p', { class: 'contest-kicker', text: `Vencedora ${contest.year}` }),
    h('h2', { text: prizeTitle(contest.season, contest.year) }),
    h(
      'a',
      { class: 'winner-card', href: `/casa/${w.id}`, 'data-link': true },
      w.cover ? h('img', { src: photoUrl(w.cover, true), alt: '', decoding: 'async' }) : h('span', { class: 'feature-placeholder' }, icon('house')),
      h(
        'span',
        { class: 'winner-text' },
        h('strong', { text: w.title }),
        starsRow(w.rating, w.ratingCount),
        w.address ? h('span', { class: 'muted', text: w.address }) : null,
      ),
    ),
    h(
      'div',
      { class: 'home-actions' },
      h('a', { href: `/casa/${w.id}`, 'data-link': true, class: 'button secondary' }, icon('house'), 'Ver a casa'),
      h('button', { type: 'button', class: 'button primary', onclick: () => sharePrize({ season: contest.season, year: contest.year, house: w }) }, icon('share'), 'Partilhar a vencedora'),
    ),
    h('a', { class: 'contest-ranking-link', href: '/ranking', 'data-link': true }, 'Ver o ranking completo'),
  );
}

// Between the end of one Christmas and the next Halloween.
function offSeasonSection() {
  return h(
    'section',
    { class: 'home-section contest' },
    h('p', { class: 'contest-kicker', text: 'Até já' }),
    h('h2', { text: 'Voltamos em outubro' }),
    h('p', { class: 'contest-lead', text: 'O Halloween começa a 1 de outubro e o Natal a 8 de novembro. Nessa altura o mapa volta a encher-se de casas.' }),
  );
}

export function renderHome(panel, { config, isCurrent }) {
  const t = seasonText();
  const contact = config?.contactEmail;
  const featuredSlot = h('section', { class: 'home-section', hidden: true });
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
        config?.offSeason ? null : h('a', { href: '/nova', 'data-link': true, class: 'button secondary' }, icon('camera'), 'Registar uma casa'),
      ),
    ),
    config?.offSeason ? offSeasonSection() : contestSection(config?.contest, isCurrent),
    featuredSlot,
    h(
      'section',
      { class: 'home-section' },
      h('h2', { text: 'Como funciona' }),
      h(
        'ol',
        { class: 'home-steps' },
        h('li', {}, icon('pin'), h('strong', { text: 'Descobre' }), h('span', { text: 'Vê no mapa ou na lista as casas decoradas perto de ti.' })),
        h('li', {}, icon('navigate'), h('strong', { text: 'Vai lá' }), h('span', { text: 'Um toque abre o caminho na app de mapas do teu telemóvel.' })),
        h('li', {}, icon('star'), h('strong', { text: 'Partilha' }), h('span', { text: 'Tira fotos e vídeos, avalia e comenta.' })),
      ),
    ),
    levelsSection(t),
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
          h('li', {}, 'Contamos as visitas ao site com o ', external('https://www.cloudflare.com/web-analytics/', 'Cloudflare Web Analytics'), ', sem cookies e sem identificar quem visita.'),
          h('li', {}, 'A proteção contra robôs é feita pelo ', external('https://www.cloudflare.com/privacypolicy/', 'Cloudflare Turnstile'), ' e o mapa usa ', external('https://www.openstreetmap.org/copyright', 'OpenStreetMap'), '.'),
        ),
      ),
    ),
    h('footer', { class: 'home-footer muted' }, 'Feito por ', external('https://www.pedroduartek.com', 'pedroduartek')),
  );

  api
    .featured()
    .then((data) => {
      if (!isCurrent()) return;
      const content = featured(data);
      if (content) {
        fill(featuredSlot, ...content);
        featuredSlot.hidden = false;
      }
      if (data.total > 0) countSlot.textContent = data.total === 1 ? '1 casa no mapa' : `${data.total} casas no mapa`;
    })
    .catch(() => undefined);
}
