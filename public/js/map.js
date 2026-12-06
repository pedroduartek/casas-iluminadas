import { api } from './api.js';
import { storageGet, storageSet, toast } from './ui.js';

const PORTUGAL = { lat: 39.6, lng: -8.0, zoom: 7 };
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

const pinIcon = (rated) =>
  L.divIcon({
    className: rated ? 'pin pin-rated' : 'pin',
    html: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7Z"/><path class="pin-star" d="m12 5.6 1.1 2.3 2.5.3-1.8 1.7.5 2.5-2.3-1.2-2.3 1.2.5-2.5-1.8-1.7 2.5-.3Z"/><g class="pin-pumpkin"><rect x="11.4" y="5" width="1.2" height="1.8" rx=".5"/><ellipse cx="10.2" cy="9.3" rx="2.1" ry="2.6"/><ellipse cx="13.8" cy="9.3" rx="2.1" ry="2.6"/><ellipse cx="12" cy="9.3" rx="1.9" ry="2.8"/></g></svg>',
    iconSize: [36, 36],
    iconAnchor: [18, 34],
  });

export function initMap(openHouse) {
  onOpenHouse = openHouse;
  const saved = storageGet('mapView', null);
  const view = saved && Number.isFinite(saved.lat) ? saved : PORTUGAL;
  map = L.map('map', { zoomControl: false, attributionControl: true, worldCopyJump: true }).setView(
    [view.lat, view.lng],
    view.zoom,
  );
  map.attributionControl.setPrefix(false);
  L.control.zoom({ position: 'topleft' }).addTo(map);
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

  map.on('moveend', () => {
    const c = map.getCenter();
    storageSet('mapView', { lat: c.lat, lng: c.lng, zoom: map.getZoom() });
    scheduleLoad();
  });
  loadHouses();

  // Center on the person only if they already allowed location before (no surprise prompt).
  navigator.permissions
    ?.query({ name: 'geolocation' })
    .then((status) => {
      if (status.state === 'granted') locate({ fly: !saved });
    })
    .catch(() => undefined);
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
  for (const house of list) {
    seen.add(house.id);
    state.houses.set(house.id, house);
    if (!markers.has(house.id)) {
      const marker = L.marker([house.lat, house.lng], {
        icon: pinIcon(house.ratingCount > 0),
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

export function locate({ fly = true, zoom = 15 } = {}) {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) {
      toast('Este dispositivo não indica a localização.', 'error');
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
        if (fly) map.flyTo([here.lat, here.lng], Math.max(map.getZoom(), zoom), { duration: 0.8 });
        listeners.forEach((fn) => fn());
        resolve(here);
      },
      (err) => {
        toast(
          err.code === err.PERMISSION_DENIED
            ? 'Não deste autorização para usar a localização.'
            : 'Não foi possível obter a tua localização.',
          'error',
        );
        resolve(null);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    );
  });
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
