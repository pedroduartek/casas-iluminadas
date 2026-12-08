import type { Env } from './env';

interface NominatimAddress {
  house_number?: string;
  road?: string;
  pedestrian?: string;
  footway?: string;
  residential?: string;
  square?: string;
  village?: string;
  town?: string;
  city?: string;
  municipality?: string;
}

/** "Rua X, Localidade" from a Nominatim address; empty when it names neither. */
export function formatPlace(address: NominatimAddress | undefined): string {
  if (!address) return '';
  const street = address.road ?? address.pedestrian ?? address.square ?? address.residential ?? address.footway;
  const locality = address.village ?? address.town ?? address.city ?? address.municipality;
  return [...new Set([street, locality].filter((p): p is string => !!p?.trim()))].join(', ').slice(0, 140);
}

const USER_AGENT = 'casasiluminadas.com (https://casasiluminadas.com)';

/** "Rua X 12, Localidade": a search result names the door number when OpenStreetMap knows it. */
function formatResult(address: NominatimAddress | undefined): string {
  if (!address?.house_number) return formatPlace(address);
  const street = address.road ?? address.pedestrian ?? address.square ?? address.residential ?? address.footway;
  if (!street) return formatPlace(address);
  return formatPlace({ ...address, road: `${street} ${address.house_number}`, pedestrian: undefined, square: undefined, residential: undefined, footway: undefined });
}

export interface PlaceResult {
  label: string;
  lat: number;
  lng: number;
}

/**
 * Addresses in Portugal that match what the person typed, from OpenStreetMap. Searched on
 * request (not while typing), as the public Nominatim service asks. Throws when it is down.
 */
export async function searchPlaces(env: Env, query: string): Promise<PlaceResult[]> {
  if (!env.GEOCODER_URL) return [];
  const url = new URL('search', env.GEOCODER_URL);
  url.search = new URLSearchParams({
    format: 'jsonv2',
    q: query,
    countrycodes: 'pt',
    addressdetails: '1',
    limit: '6',
    'accept-language': 'pt',
  }).toString();
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`geocoder ${res.status}`);
  const rows = (await res.json()) as { lat: string; lon: string; display_name?: string; address?: NominatimAddress }[];
  const seen = new Set<string>();
  const results: PlaceResult[] = [];
  for (const row of rows) {
    const lat = Number(row.lat);
    const lng = Number(row.lon);
    const label = formatResult(row.address) || (row.display_name ?? '').split(',').slice(0, 3).join(',').trim();
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !label || seen.has(label)) continue;
    seen.add(label);
    results.push({ label, lat, lng });
  }
  return results;
}

/**
 * The street and locality of a point, from OpenStreetMap. Best effort: a slow or failed
 * lookup gives an empty string and never blocks publishing.
 */
export async function placeName(env: Env, lat: number, lng: number): Promise<string> {
  if (!env.GEOCODER_URL) return '';
  const url = new URL(env.GEOCODER_URL);
  url.search = new URLSearchParams({
    format: 'jsonv2',
    lat: lat.toFixed(6),
    lon: lng.toFixed(6),
    zoom: '17',
    addressdetails: '1',
    'accept-language': 'pt',
  }).toString();
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return '';
    const data = (await res.json()) as { address?: NominatimAddress };
    return formatPlace(data.address);
  } catch {
    return '';
  }
}
