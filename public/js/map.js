import { api } from './api.js';
import { h, openDialog, toast } from './ui.js';

// Greater Lisbon, both banks of the Tagus: where the site opens until the visitor's location is known.
const DEFAULT_VIEW = { lat: 38.68, lng: -9.15, zoom: 11 };
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

let map;
let cluster;
let userMarker;
let loadController;
let loadTimer;
let onOpenHouse = () => {};
const markers = new Map();
export const state = { houses: new Map(), user: null };
const listeners = new Set();

export function onHousesChanged(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Pin sizes by relevance: 0 normal, 1 a stand-out house, 2 one of the most loved.
const PIN_SIZES = [36, 44, 52];

const pinIcon = (rated, tier = 0) =>
  L.divIcon({
    className: `pin${rated ? ' pin-rated' : ''}${tier ? ` pin-tier-${tier}` : ''}`,
    // Christmas: a decorated tree. Halloween: the classic pin with a pumpkin (CSS picks one by season).
    html: '<svg viewBox="0 0 24 24" aria-hidden="true"><g class="pin-tree"><rect class="trunk" x="10.6" y="20" width="2.8" height="3.2" rx=".4"/><path class="leaves" d="M12 3.2 7 9.6h2.4l-3.8 5h2.6L4 20.4h16l-4.2-5.8h2.6l-3.8-5H17Z"/><circle class="ball" cx="10" cy="12.6" r=".9"/><circle class="ball gold" cx="14.3" cy="15.8" r=".9"/><circle class="ball" cx="9" cy="18" r=".9"/><circle class="ball gold" cx="12.6" cy="9.4" r=".8"/><circle class="ball" cx="15.6" cy="18.6" r=".8"/><path class="tree-star" d="m12 .6.75 1.55 1.7.2-1.25 1.15.35 1.7L12 4.35l-1.55.85.35-1.7-1.25-1.15 1.7-.2Z"/></g><g class="pin-classic"><path d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7Z"/><g class="pin-pumpkin"><rect x="11.4" y="5" width="1.2" height="1.8" rx=".5"/><ellipse cx="10.2" cy="9.3" rx="2.1" ry="2.6"/><ellipse cx="13.8" cy="9.3" rx="2.1" ry="2.6"/><ellipse cx="12" cy="9.3" rx="1.9" ry="2.8"/></g></g></svg>',
    iconSize: [PIN_SIZES[tier], PIN_SIZES[tier]],
    iconAnchor: [PIN_SIZES[tier] / 2, PIN_SIZES[tier] - 2],
  });

// Same Bayesian average as the list: a few ratings are pulled towards 3.5.
const PRIOR_RATING = 3.5;
const PRIOR_WEIGHT = 5;

/** How much a house stands out: ratings, comments and visits, each with diminishing returns. 0 without any. */
export function relevance(house) {
  const ratings = house.ratingCount ?? 0;
  const comments = house.commentCount ?? 0;
  const views = house.views ?? 0;
  if (!ratings && !comments && !views) return 0;
  const quality = ratings ? ((house.rating ?? 0) * ratings + PRIOR_RATING * PRIOR_WEIGHT) / (ratings + PRIOR_WEIGHT) - 3 : 0;
  return Math.max(0, 2 * quality + 1.5 * Math.log1p(ratings) + Math.log1p(comments) + 0.5 * Math.log1p(views));
}

/** The top 10% of the houses on screen get tier 2, the next 25% tier 1; houses nobody touched stay at 0. */
export function relevanceTiers(houses) {
  const ranked = houses.map((h) => [h.id, relevance(h)]).filter(([, r]) => r > 0).sort((a, b) => b[1] - a[1]);
  const top = Math.ceil(houses.length * 0.1);
  const next = Math.ceil(houses.length * 0.35);
  const tiers = new Map();
  ranked.forEach(([id], i) => tiers.set(id, i < top ? 2 : i < next ? 1 : 0));
  return tiers;
}

export function initMap(openHouse) {
  onOpenHouse = openHouse;
  map = L.map('map', { zoomControl: false, attributionControl: true, worldCopyJump: true }).setView(
    [DEFAULT_VIEW.lat, DEFAULT_VIEW.lng],
    DEFAULT_VIEW.zoom,
  );
  map.attributionControl.setPrefix(false);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.tileLayer(TILE_URL, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(map);

  cluster = L.markerClusterGroup({
    showCoverageOnHover: false,
    maxClusterRadius: 50,
    iconCreateFunction: (c) =>
      L.divIcon({
        className: 'cluster',
        html: `<span>${c.getChildCount()}</span>`,
        iconSize: [42, 42],
      }),
  });
  map.addLayer(cluster);

  map.on('moveend', scheduleLoad);
  loadHouses();

  // Ask for the location right away and center on it; if refused, the map stays on the default view.
  // Not when a house (opened from a shared link) or the new-house picker is on screen by then.
  locate({ quiet: true, zoom: 14, fly: () => ['/', '/mapa', '/lista'].includes(location.pathname) });
}

export function getMap() {
  return map;
}

function scheduleLoad() {
  clearTimeout(loadTimer);
  loadTimer = setTimeout(loadHouses, 250);
}

async function loadHouses() {
  const bounds = map.getBounds().pad(0.3);
  const bbox = [
    Math.max(-180, bounds.getWest()),
    Math.max(-90, bounds.getSouth()),
    Math.min(180, bounds.getEast()),
    Math.min(90, bounds.getNorth()),
  ];
  loadController?.abort();
  loadController = new AbortController();
  try {
    const data = await api.houses(bbox, loadController.signal);
    setHouses(data.houses);
  } catch (err) {
    if (err?.name !== 'AbortError') toast(err.message, 'error');
  }
}

function setHouses(list) {
  const seen = new Set();
  const toAdd = [];
  const tiers = relevanceTiers(list);
  for (const house of list) {
    seen.add(house.id);
    state.houses.set(house.id, house);
    const tier = tiers.get(house.id) ?? 0;
    const existing = markers.get(house.id);
    if (existing && (existing.options.tier !== tier || existing.options.rated !== house.ratingCount > 0)) {
      existing.options.tier = tier;
      existing.options.rated = house.ratingCount > 0;
      existing.setIcon(pinIcon(house.ratingCount > 0, tier));
      existing.setZIndexOffset(tier * 1000);
    }
    if (!existing) {
      const marker = L.marker([house.lat, house.lng], {
        icon: pinIcon(house.ratingCount > 0, tier),
        tier,
        rated: house.ratingCount > 0,
        zIndexOffset: tier * 1000,
        title: house.title,
        alt: house.title,
        keyboard: true,
      });
      marker.on('click', () => onOpenHouse(house.id));
      markers.set(house.id, marker);
      toAdd.push(marker);
    }
  }
  const toRemove = [];
  for (const [id, marker] of markers) {
    if (!seen.has(id)) {
      toRemove.push(marker);
      markers.delete(id);
      state.houses.delete(id);
    }
  }
  if (toRemove.length) cluster.removeLayers(toRemove);
  if (toAdd.length) cluster.addLayers(toAdd);
  listeners.forEach((fn) => fn());
}

/** Keeps the list and markers in step after a change made in this browser. */
export function upsertHouse(house) {
  const existing = markers.get(house.id);
  if (existing) {
    cluster.removeLayer(existing);
    markers.delete(house.id);
  }
  setHouses([...state.houses.values()].filter((h) => h.id !== house.id).concat(house));
}

export function removeHouse(id) {
  setHouses([...state.houses.values()].filter((h) => h.id !== id));
}

export function refreshHouses() {
  loadHouses();
}

export function locate({ fly = true, zoom = 15, quiet = false } = {}) {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) {
      if (!quiet) toast('Este dispositivo não indica a localização.', 'error');
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        state.user = here;
        if (!userMarker) {
          userMarker = L.circleMarker([here.lat, here.lng], {
            radius: 8,
            className: 'user-dot',
            interactive: false,
          }).addTo(map);
        } else {
          userMarker.setLatLng([here.lat, here.lng]);
        }
        if (typeof fly === 'function' ? fly() : fly) map.flyTo([here.lat, here.lng], Math.max(map.getZoom(), zoom), { duration: 0.8 });
        listeners.forEach((fn) => fn());
        resolve(here);
      },
      (err) => {
        resolve(null);
        if (quiet) return;
        if (err.code !== err.PERMISSION_DENIED) {
          toast('Não foi possível obter a tua localização.', 'error');
          return;
        }
        // A dismissed prompt comes back on the next tap, so say nothing. A blocked one never does:
        // only the person can lift it, so explain how.
        isLocationBlocked().then((blocked) => {
          if (blocked) blockedLocationDialog();
        });
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    );
  });
}

/** True when the browser will not ask again. Unknown (no Permissions API) counts as blocked. */
async function isLocationBlocked() {
  try {
    const status = await navigator.permissions.query({ name: 'geolocation' });
    return status.state === 'denied';
  } catch {
    return true;
  }
}

function blockedLocationDialog() {
  return openDialog((close) =>
    h(
      'div',
      { class: 'dialog-body' },
      h('h2', { text: 'A localização está bloqueada' }),
      h('p', { text: 'O teu browser guardou que este site não pode usar a localização, por isso já não volta a perguntar. Para voltar a permitir:' }),
      h(
        'ul',
        { class: 'dialog-steps' },
        h('li', {}, h('strong', { text: 'Android: ' }), 'toca no ícone à esquerda do endereço, depois em Permissões e em Localização, e escolhe Permitir.'),
        h('li', {}, h('strong', { text: 'iPhone: ' }), 'toca em “aA” na barra do endereço, depois em Definições do website, e põe a Localização em Permitir.'),
        h('li', {}, h('strong', { text: 'Computador: ' }), 'clica no cadeado ao lado do endereço e ativa a Localização.'),
      ),
      h('p', { class: 'muted', text: 'Depois recarrega a página.' }),
      h(
        'div',
        { class: 'button-column' },
        h('button', { type: 'button', class: 'button primary', text: 'Recarregar a página', onclick: () => location.reload() }),
        h('button', { type: 'button', class: 'link-button', text: 'Fechar', onclick: () => close(null) }),
      ),
    ),
  );
}

/** Centers the house in the part of the map that the open panel does not cover. */
export function focusHouse(house, panel) {
  const zoom = map.getZoom() < 15 ? 17 : map.getZoom();
  const size = map.getSize();
  const mapRect = map.getContainer().getBoundingClientRect();
  let target = L.point(size.x / 2, size.y / 2);
  if (panel && !panel.hidden) {
    const rect = panel.getBoundingClientRect();
    const isSideSheet = rect.left - mapRect.left > size.x * 0.3;
    if (isSideSheet) target = L.point((rect.left - mapRect.left) / 2, size.y / 2);
    else target = L.point(size.x / 2, Math.max(40, (rect.top - mapRect.top) / 2 + 12));
  }
  const point = map.project([house.lat, house.lng], zoom);
  const center = point.subtract(target.subtract(L.point(size.x / 2, size.y / 2)));
  map.setView(map.unproject(center, zoom), zoom, { animate: true });
}

export function invalidateSize() {
  map?.invalidateSize();
}
