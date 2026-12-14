// Texts and looks that change with the active season. The server decides the season.
import { storageSet } from './ui.js';

const SEASONS = {
  christmas: {
    brand: 'Casas Iluminadas',
    icon: '/icons/icon-christmas.svg',
    name: 'Natal',
    decorations: 'decorações de Natal',
    tagline: 'o mapa das casas mais iluminadas',
    titlePlaceholder: 'Ex.: A casa das renas',
    descriptionPlaceholder: 'O que tem de especial… (opcional)',
    heroLead: 'Descobre as casas mais iluminadas perto de ti, vê as fotos e vai lá ver as luzes ao vivo.',
    prize: 'A casa mais iluminada',
    contestLead: 'Avalia as tuas casas favoritas. Quando as avaliações fecharem, a mais bem avaliada é a casa mais iluminada do ano.',
    levelsTitle: 'Enfeita a árvore da tua casa favorita',
    levelsLead: 'No mapa, cada casa é uma árvore de Natal. Quanto mais carinho recebe, mais enfeitada fica: são 10 níveis, da árvore simples à mais decorada do bairro, com luzes, neve e presentes.',
    themeColor: '#0b1020',
  },
  halloween: {
    brand: 'Casas Iluminadas',
    icon: '/icons/icon-halloween.svg',
    name: 'Halloween',
    decorations: 'decorações de Halloween',
    tagline: 'o mapa das casas mais assustadoras',
    titlePlaceholder: 'Ex.: A casa das abóboras',
    descriptionPlaceholder: 'Se dão doces, o que tem de especial… (opcional)',
    heroLead: 'Descobre as casas mais assustadoras perto de ti, vê as fotos e vai lá, se tiveres coragem.',
    prize: 'A casa mais assustadora',
    contestLead: 'Avalia as tuas casas favoritas. Quando as avaliações fecharem, a mais bem avaliada é a casa mais assustadora do ano.',
    levelsTitle: 'Assombra a abóbora da tua casa favorita',
    levelsLead: 'No mapa, cada casa é uma abóbora. Quanto mais carinho recebe, mais assustadora fica: são 10 níveis, da abóbora simples à mais assombrada do bairro, com morcegos, fantasmas e chapéu de bruxa.',
    themeColor: '#120b18',
  },
};

let current = document.documentElement.dataset.season === 'halloween' ? 'halloween' : 'christmas';

export function season() {
  return current;
}

export function seasonText() {
  return SEASONS[current];
}

export function textFor(name) {
  return SEASONS[name] ?? SEASONS.christmas;
}

/** Applies the season the server reported. Returns true if it changed. */
export function applySeason(name) {
  const next = SEASONS[name] ? name : 'christmas';
  storageSet('season', next);
  const changed = next !== current;
  current = next;
  const t = SEASONS[next];
  document.documentElement.dataset.season = next;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.themeColor);
  // Each season is its own site to the visitor: name and icon change with it.
  document.querySelectorAll('.brand-name').forEach((el) => (el.textContent = t.brand));
  document.querySelectorAll('.brand-icon').forEach((el) => el.setAttribute('src', t.icon));
  document.querySelector('link[rel="icon"]')?.setAttribute('href', t.icon);
  document.getElementById('map')?.setAttribute('aria-label', `Mapa das casas com ${t.decorations}`);
  return changed;
}

export function pageTitle(page) {
  const t = seasonText();
  return page ? `${page} · ${t.brand}` : `${t.brand}: ${t.tagline}`;
}
