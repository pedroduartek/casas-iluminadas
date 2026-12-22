import { api, setContestPreview } from './api.js';
import { initMap, invalidateSize, locate } from './map.js';
import { applySeason, pageTitle, season } from './season.js';
import { preloadTurnstile, setSiteKey } from './turnstile.js';
import { fill, h, icon, toast } from './ui.js';
import { everySecond, shortTimeLeft } from './contest.js';
import { renderAdd } from './views/add.js';
import { renderHome } from './views/home.js';
import { closeViewer, renderHouse } from './views/house.js';
import { renderList } from './views/list.js';
import { renderRanking } from './views/ranking.js';

const panel = document.getElementById('panel');
let cleanup = null;
let routeId = 0;
let currentPath = '';
let config = { turnstileSiteKey: '', contactEmail: '', season: season() };

function navigate(path, { replace = false } = {}) {
  if (path === location.pathname) {
    route();
    return;
  }
  if (replace) history.replaceState({ fromApp: true }, '', path);
  else history.pushState({ fromApp: true }, '', path);
  route();
}

function close() {
  // Go back if the previous page was ours (keeps the phone's back button natural).
  if (history.state?.fromApp) history.back();
  else navigate('/mapa');
}

function setActiveNav(name) {
  for (const link of document.querySelectorAll('.bottom-nav a')) {
    if (link.dataset.nav === name) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

function route() {
  if (typeof cleanup === 'function') cleanup();
  cleanup = null;
  closeViewer();
  const id = ++routeId;
  currentPath = location.pathname;
  const path = location.pathname.replace(/\/+$/, '') || '/';
  // Async views check this before drawing, so a slow answer never paints over a newer page.
  const ctx = { navigate, close, config, isCurrent: () => id === routeId };
  const houseMatch = /^\/casa\/([A-Za-z0-9]{12})$/.exec(path);

  panel.hidden = false;
  panel.className = 'panel';
  document.body.dataset.view = 'panel';

  if (houseMatch) {
    setActiveNav('');
    const houseId = houseMatch[1];
    const reload = () => renderHouse(panel, houseId, { close, reload, keepView: true, isCurrent: ctx.isCurrent });
    renderHouse(panel, houseId, { close, reload, isCurrent: ctx.isCurrent });
    document.title = pageTitle('Casa');
  } else if (path === '/lista') {
    setActiveNav('list');
    panel.className = 'panel page';
    document.body.dataset.view = 'page';
    cleanup = renderList(panel, ctx);
    document.title = pageTitle('Lista');
  } else if (path === '/ranking') {
    setActiveNav('');
    panel.className = 'panel page';
    document.body.dataset.view = 'page';
    renderRanking(panel, ctx);
    document.title = pageTitle('Ranking');
  } else if (path === '/nova') {
    setActiveNav('add');
    // A full page over the map; the map shows only while choosing the place.
    panel.className = 'panel page';
    document.body.dataset.view = 'page';
    cleanup = renderAdd(panel, ctx);
    document.title = pageTitle('Registar casa');
  } else if (path === '/mapa') {
    setActiveNav('map');
    panel.hidden = true;
    panel.replaceChildren();
    document.body.dataset.view = 'map';
    document.title = pageTitle('Mapa');
  } else {
    // The front page; old links to /sobre land here too, where that text now lives.
    if (path !== '/') history.replaceState(null, '', '/');
    setActiveNav('home');
    panel.className = 'panel home';
    document.body.dataset.view = 'home';
    renderHome(panel, ctx);
    document.title = pageTitle('');
  }
  if (!panel.hidden) {
    panel.scrollTop = 0;
    panel.focus({ preventScroll: true });
  }
  invalidateSize();
}

// In-app links: intercept clicks on [data-link] so the map stays loaded.
document.addEventListener('click', (event) => {
  const link = event.target.closest('a[data-link]');
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const url = new URL(link.href);
  if (url.origin !== location.origin) return;
  event.preventDefault();
  history.pushState({ fromApp: true }, '', url.pathname);
  route();
});

window.addEventListener('popstate', () => {
  // The back button closes the photo viewer first (it has its own history entry).
  if (closeViewer() && location.pathname === currentPath) return;
  route();
});
window.addEventListener('app:navigate', (event) => {
  const { path, replace } = event.detail;
  // A replaced entry keeps the old one's origin, so "close" never leaves the site.
  if (replace) history.replaceState({ fromApp: Boolean(history.state?.fromApp) }, '', path);
  else history.pushState({ fromApp: true }, '', path);
  route();
});

document.getElementById('locate-button').addEventListener('click', () => {
  // Picking a house's place needs the street, so zoom in close.
  locate(document.body.classList.contains('picking') ? { zoom: 18 } : undefined);
});

// The top bar grows or shrinks between views; the map learns its final size once that ends.
document.body.addEventListener('transitionend', (event) => {
  if (event.target === document.body && event.propertyName === '--topbar') invalidateSize();
});

// The contest on the map: time left until ratings close, then a link to the winner.
const pill = document.getElementById('contest-pill');
let pillRun = 0;

function showContest(contest) {
  const run = ++pillRun;
  if (config.offSeason) {
    pill.hidden = false;
    pill.href = '/';
    fill(pill, icon('clock'), h('strong', { text: 'Voltamos em outubro' }));
    return;
  }
  if (!contest || (contest.closed && !contest.winner)) {
    pill.hidden = true;
    return;
  }
  pill.hidden = false;
  if (contest.closed) {
    pill.href = `/casa/${contest.winner.id}`;
    fill(pill, icon('star'), h('span', { text: `Vencedora ${contest.year}:` }), h('strong', { text: contest.winner.title }));
    return;
  }
  pill.href = '/';
  const left = h('strong');
  fill(pill, icon('clock'), h('span', { text: 'Avaliações fecham em' }), left);
  everySecond(
    contest.closesAt,
    (done) => {
      left.textContent = shortTimeLeft(contest.closesAt);
      if (done) awaitWinner();
    },
    () => run === pillRun,
  );
}

/** At the close, asks for the winner until the server has it (the config is cached for half a minute). */
async function awaitWinner() {
  for (let i = 0; i < 15; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    try {
      const next = await api.config();
      if (!next.contest?.closed) continue;
      config = next;
      showContest(next.contest);
      // The front page and house pages show the result; the map and forms are left alone.
      if (location.pathname === '/' || location.pathname === '/ranking' || location.pathname.startsWith('/casa/')) route();
      return;
    } catch {
      // Try again on the next round.
    }
  }
}

const PREVIEW_PARAM = 'simular';
const PREVIEW_VALUE = 'fim-do-concurso';
const PREVIEW_KEY = 'contestPreview';

/**
 * The admin's preview of the closed contest, opened from the admin board with ?simular=fim-do-concurso.
 * It stays on in this tab (reloads included) until "Sair".
 */
async function startPreview() {
  const params = new URLSearchParams(location.search);
  const asked = params.get(PREVIEW_PARAM) === PREVIEW_VALUE;
  let on = false;
  try {
    on = sessionStorage.getItem(PREVIEW_KEY) === '1';
  } catch {
    // No session storage: the preview lasts until the page reloads.
  }
  if (asked) {
    params.delete(PREVIEW_PARAM);
    const query = params.toString();
    history.replaceState(history.state, '', `${location.pathname}${query ? `?${query}` : ''}`);
  }
  if (!asked && !on) return;
  try {
    setContestPreview(await api.contestPreview());
  } catch {
    try {
      sessionStorage.removeItem(PREVIEW_KEY);
    } catch {
      // Nothing to clear.
    }
    toast('Só a administração pode simular o fim do concurso. Abre-o a partir do painel de administração.', 'error');
    return;
  }
  try {
    sessionStorage.setItem(PREVIEW_KEY, '1');
  } catch {
    // Lasts until the page reloads.
  }
  const bar = h(
    'div',
    { class: 'preview-bar', role: 'status' },
    h('span', { text: 'Simulação do fim do concurso' }),
    h('button', {
      type: 'button',
      class: 'button secondary',
      text: 'Sair',
      onclick: () => {
        try {
          sessionStorage.removeItem(PREVIEW_KEY);
        } catch {
          // Nothing to clear.
        }
        location.reload();
      },
    }),
  );
  document.body.append(bar);
  document.body.classList.add('previewing');
}

async function start() {
  applySeason(season());
  if (!window.L) {
    toast('Não foi possível carregar o mapa. Recarrega a página.', 'error');
    return;
  }
  await startPreview();
  initMap((id) => {
    history.pushState({ fromApp: true }, '', `/casa/${id}`);
    route();
  });
  route();
  // Animate view changes from now on, not the first draw.
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add('animated')));
  try {
    config = await api.config();
    setSiteKey(config.turnstileSiteKey);
    // Texts and the house form follow the season, so redraw if it differs from the remembered one.
    const changed = applySeason(config.season);
    showContest(config.contest);
    // The front page shows the contact email from the config, and the list and front page the off-season message.
    if (changed || location.pathname === '/' || (config.offSeason && location.pathname === '/lista')) route();
    if ('requestIdleCallback' in window) requestIdleCallback(preloadTurnstile);
    else setTimeout(preloadTurnstile, 2000);
  } catch (err) {
    toast(err.message, 'error');
  }
}

// Module scripts run after the deferred Leaflet scripts, so L is ready here.
start();
