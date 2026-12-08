import type { Env } from '../env';
import { HttpError, json } from '../http';
import { placeName, searchPlaces } from '../geocode';
import { LIMITS, rateLimit } from '../ratelimit';
import { clientNetwork, privateHash } from '../util';
import { cleanText, parseCoordinate } from '../validation';

async function limitLookups(req: Request, env: Env): Promise<void> {
  await rateLimit(env, 'geocode', await privateHash(env, 'ip', clientNetwork(req)), LIMITS.geocode);
  await rateLimit(env, 'geocode', 'all', LIMITS.geocodeAll);
}

/** GET /api/places?q=: addresses that match a search, to choose where a house is. */
export async function findPlaces(req: Request, env: Env): Promise<Response> {
  const query = cleanText(new URL(req.url).searchParams.get('q'), { field: 'q', label: 'Morada', min: 3, max: 120 });
  await limitLookups(req, env);
  try {
    return json({ results: await searchPlaces(env, query) });
  } catch {
    throw new HttpError(503, 'geocoder_down', 'A pesquisa de moradas não está a responder. Tenta outra vez ou escolhe no mapa.');
  }
}

/** GET /api/place?lat=&lng=: the street and locality of a point, shown back before publishing. */
export async function describePlace(req: Request, env: Env): Promise<Response> {
  const params = new URL(req.url).searchParams;
  const lat = parseCoordinate(params.get('lat'), 'lat');
  const lng = parseCoordinate(params.get('lng'), 'lng');
  await limitLookups(req, env);
  return json({ place: await placeName(env, lat, lng) });
}
