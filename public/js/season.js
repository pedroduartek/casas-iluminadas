// Texts and looks that change with the active season. The server decides the season.
import { storageSet } from './ui.js';

export const BRAND = 'Casas Iluminadas';

const SEASONS = {
  christmas: {
    name: 'Natal',
    decorations: 'decorações de Natal',
    tagline: 'o mapa das casas mais iluminadas no Natal',
    titlePlaceholder: 'Ex.: A casa das renas',
    descriptionPlaceholder: 'Horário das luzes, o que tem de especial… (opcional)',
    intro: 'mapa feito por todos com as casas mais bem decoradas no Natal',
    footer: 'Feito com carinho para o Natal.',
    themeColor: '#0b1020',
  },
  halloween: {
    name: 'Halloween',
    decorations: 'decorações de Halloween',
    tagline: 'o mapa das casas mais assustadoras no Halloween',
    titlePlaceholder: 'Ex.: A casa das abóboras',
    descriptionPlaceholder: 'Horário, se dão doces, o que tem de especial… (opcional)',
    intro: 'mapa feito por todos com as casas mais bem decoradas no Halloween',
    footer: 'Feito com carinho (e umas abóboras) para o Halloween.',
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
  const subtitle = document.getElementById('brand-season');
  if (subtitle) subtitle.textContent = t.name;
  document.getElementById('map')?.setAttribute('aria-label', `Mapa das casas com ${t.decorations}`);
  return changed;
}

export function pageTitle(page) {
  return page ? `${page} · ${BRAND}` : `${BRAND}: ${seasonText().tagline}`;
}
