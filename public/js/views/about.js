import { BRAND, seasonText } from '../season.js';
import { fill, h, icon } from '../ui.js';

export function renderAbout(panel, { close, config }) {
  const contact = config?.contactEmail;
  const t = seasonText();
  fill(panel,
    h('div', { class: 'sheet-head' }, h('h1', { text: 'Sobre' }), h('button', { type: 'button', class: 'icon-button close', 'aria-label': 'Fechar', onclick: close }, icon('close'))),
    h(
      'article',
      { class: 'prose' },
      h('p', { text: `O ${BRAND} é um ${t.intro}. Não precisas de conta: abre o mapa, escolhe uma casa e vai lá com o Google Maps, o Waze ou a app de mapas do teu telemóvel.` }),
      h('p', { text: 'O site muda com a época: no Natal mostra as casas de Natal e no Halloween as casas de Halloween. As casas de cada época voltam a aparecer no ano seguinte.' }),

      h('h2', { text: 'Regras' }),
      h(
        'ul',
        {},
        h('li', { text: 'Publica só o exterior das casas, visto da rua ou de um espaço público.' }),
        h('li', { text: 'Nada de pessoas identificáveis, matrículas, o interior das casas ou nomes de moradores.' }),
        h('li', { text: 'Respeita os vizinhos: não entres em propriedade privada, não bloqueies garagens e evita barulho à noite.' }),
        h('li', { text: 'Sem publicidade, links, contactos ou redes sociais nos textos.' }),
        h('li', { text: 'Não podes avaliar a casa que registaste. Para travar batota, algumas publicações e avaliações ficam à espera de revisão antes de contarem.' }),
      ),
      h('p', { text: 'Se algo não cumprir as regras, usa o botão Denunciar. Depois de várias denúncias o conteúdo fica oculto até ser revisto.' }),

      h('h2', { text: 'É a tua casa?' }),
      h('p', {}, 'Se a tua casa aparece aqui e preferes que não apareça, abre-a no mapa, carrega em Denunciar e escolhe “Sou o dono e quero que seja removida”.', contact ? [' Também podes escrever para ', h('a', { href: `mailto:${contact}`, text: contact }), '.'] : null),

      h('h2', { text: 'Privacidade' }),
      h(
        'ul',
        {},
        h('li', { text: 'Não há contas, cookies de rastreio nem publicidade.' }),
        h('li', { text: 'As fotos são reduzidas no teu telemóvel e o servidor apaga os metadados (como a localização GPS de onde a foto foi tirada) antes de as guardar.' }),
        h('li', { text: 'Para travar abusos guardamos apenas uma impressão cifrada e irreversível do endereço de rede de quem publica, nunca o endereço em si.' }),
        h('li', { text: 'A tua localização só é usada no teu telemóvel, para centrar o mapa e ordenar a lista. Nunca é guardada.' }),
        h('li', {}, 'A proteção contra robôs é feita pelo ', h('a', { href: 'https://www.cloudflare.com/privacypolicy/', target: '_blank', rel: 'noopener noreferrer', text: 'Cloudflare Turnstile' }), ' e o mapa usa ', h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener noreferrer', text: 'OpenStreetMap' }), '.'),
      ),
      h('p', { class: 'muted', text: t.footer }),
      h('p', { class: 'muted' }, 'by ', h('a', { href: 'https://github.com/pedroduartek', target: '_blank', rel: 'noopener noreferrer', text: 'pedroduartek' })),
    ),
  );
}
