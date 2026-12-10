import { api } from './api.js';
import { h, openDialog, toast } from './ui.js';
import { decorationLevel, pumpkinSvg, treeSvg } from './pins.js';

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

const PIN_SIZE = 42;
// Houses this close to the map's center that are off screen get an arrow on the map's edge.
const NEARBY_M = 5000;
// Clear of the strings of lights that hang over the top and bottom of the map.
const EDGE_INSET_X = 30;
const EDGE_INSET_Y = 46;
let edgeLayer;
const edgeArrows = new Map();

// A Christmas tree or a Halloween pumpkin, decorated by how loved the house is (CSS shows the active season's).
const pinIcon = (rated, level = 1) =>
  L.divIcon({
    className: `pin pin-level-${level}${rated ? ' pin-rated' : ''}`,
    html: `<svg viewBox="-1 -2 26 26" aria-hidden="true">${treeSvg(level)}${pumpkinSvg(level)}</svg>`,
    iconSize: [PIN_SIZE, PIN_SIZE],
    iconAnchor: [PIN_SIZE / 2, PIN_SIZE - 2],
  });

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
    // Grouping is off for now: every house shows on its own. Remove this line to group again.
    disableClusteringAtZoom: 0,
    iconCreateFunction: (c) =>
      L.divIcon({
        className: 'cluster',
        html: `<span>${c.getChildCount()}</span>`,
        iconSize: [42, 42],
      }),
  });
  map.addLayer(cluster);

  edgeLayer = L.DomUtil.create('div', 'edge-arrows', map.getContainer());
  L.DomEvent.disableClickPropagation(edgeLayer);
  map.on('move zoom resize', updateEdgeArrows);
  map.on('moveend', scheduleLoad);
  loadHouses();

  // Ask for the location right away and center on it; if refused, the map stays on the default view.
  // Not when a house (opened from a shared link) or the new-house picker is on screen by then.
  locate({ quiet: true, zoom: 14, fly: () => ['/', '/mapa', '/lista'].includes(location.pathname) });
}

const PIN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7Zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5Z"/></svg>';

/** The red pin that marks where a new house is: its point is the tip. */
export function placePinIcon() {
  return L.divIcon({ className: 'place-pin', html: PIN_SVG, iconSize: [48, 48], iconAnchor: [24, 46] });
}

/** A small map that only shows a point (no dragging or zooming), to confirm a chosen place. */
export function miniMap(el, point) {
  const mini = L.map(el, {
    zoomControl: false,
    dragging: false,
    touchZoom: false,
    doubleClickZoom: false,
    scrollWheelZoom: false,
    boxZoom: false,
    keyboard: false,
    tap: false,
  }).setView([point.lat, point.lng], 17);
  mini.attributionControl.setPrefix(false);
  L.tileLayer(TILE_URL, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(mini);
  L.marker([point.lat, point.lng], { icon: placePinIcon(), interactive: false, keyboard: false }).addTo(mini);
  return mini;
}

export function getMap() {
  return map;
}

function scheduleLoad() {
  clearTimeout(loadTimer);
  loadTimer = setTimeout(loadHouses, 250);
}

async function loadHouses() {
  // Also the whole 5 km around the center, so the edge arrows know about houses off screen.
  const bounds = map.getBounds().pad(0.3).extend(map.getCenter().toBounds(NEARBY_M * 2));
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
  for (const house of list) {
    seen.add(house.id);
    state.houses.set(house.id, house);
    const tier = decorationLevel(house);
    const existing = markers.get(house.id);
    if (existing && (existing.options.tier !== tier || existing.options.rated !== house.ratingCount > 0)) {
      existing.options.tier = tier;
      existing.options.rated = house.ratingCount > 0;
      existing.setIcon(pinIcon(house.ratingCount > 0, tier));
      existing.setZIndexOffset(tier * 100);
    }
    if (!existing) {
      const marker = L.marker([house.lat, house.lng], {
        icon: pinIcon(house.ratingCount > 0, tier),
        tier,
        rated: house.ratingCount > 0,
        zIndexOffset: tier * 100,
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
  updateEdgeArrows();
  listeners.forEach((fn) => fn());
}

/** One arrow per house within 5 km of the center that the current view leaves out, on the edge towards it. */
function updateEdgeArrows() {
  if (!edgeLayer) return;
  const size = map.getSize();
  const center = map.getCenter();
  const view = map.getBounds();
  const cx = size.x / 2;
  const cy = size.y / 2;
  const seen = new Set();
  for (const house of state.houses.values()) {
    const at = L.latLng(house.lat, house.lng);
    const meters = center.distanceTo(at);
    if (view.contains(at) || meters > NEARBY_M) continue;
    const p = map.latLngToContainerPoint(at);
    const dx = p.x - cx;
    const dy = p.y - cy;
    const t = Math.min((cx - EDGE_INSET_X) / Math.max(Math.abs(dx), 1e-6), (cy - EDGE_INSET_Y) / Math.max(Math.abs(dy), 1e-6));
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    const level = decorationLevel(house);
    const label = `${house.title}, a ${(meters / 1000).toLocaleString('pt-PT', { maximumFractionDigits: 1 })} km`;
    let el = edgeArrows.get(house.id);
    if (!el) {
      el = h('button', { type: 'button', class: 'edge-arrow', onclick: () => onOpenHouse(house.id) });
      el.append(h('span', { class: 'edge-pointer' }), h('span', { class: 'edge-pin pin' }));
      edgeArrows.set(house.id, el);
      edgeLayer.append(el);
    }
    const look = `${level}${house.ratingCount > 0 ? 'r' : ''}`;
    if (el.dataset.look !== look) {
      el.dataset.look = look;
      const pin = el.querySelector('.edge-pin');
      pin.className = `edge-pin pin pin-level-${level}${house.ratingCount > 0 ? ' pin-rated' : ''}`;
      pin.innerHTML = `<svg viewBox="-1 -2 26 26" aria-hidden="true">${treeSvg(level)}${pumpkinSvg(level)}</svg>`;
    }
    el.title = label;
    el.setAttribute('aria-label', label);
    el.style.transform = `translate(${cx + dx * t}px, ${cy + dy * t}px)`;
    el.firstChild.style.transform = `rotate(${angle}deg)`;
    seen.add(house.id);
  }
  for (const [id, el] of edgeArrows) {
    if (!seen.has(id)) {
      el.remove();
      edgeArrows.delete(id);
    }
  }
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
