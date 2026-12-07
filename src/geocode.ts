import type { Env } from './env';

interface NominatimAddress {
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
      headers: { 'User-Agent': 'casasiluminadas.com (https://casasiluminadas.com)' },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return '';
    const data = (await res.json()) as { address?: NominatimAddress };
    return formatPlace(data.address);
  } catch {
    return '';
  }
}
