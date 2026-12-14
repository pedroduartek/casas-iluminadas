import type { Env } from '../env';
import { currentContest, currentEdition, houseResult, PRIOR_RATING, PRIOR_WEIGHT } from '../contest';
import { logActivity } from '../activity';
import { addPhotoBytes, assertPhotoBudget } from '../budget';
import { HttpError, json, readMultipart } from '../http';
import { sanitizeJpeg, type CleanJpeg } from '../images';
import { LIMITS, rateLimit } from '../ratelimit';
import { assertNotBlocked, type Season } from '../settings';
import { photoKey, refreshHouseStats } from '../stats';
import { mustHoldNewContent, needsReview } from '../abuse';
import { verifyTurnstile } from '../turnstile';
import { placeName } from '../geocode';
import { parseLightsOff, parseLightsOn } from '../hours';
import { checkVideo, looksLikeVideo, MAX_VIDEO_BYTES } from '../video';
import { clientIp, clientNetwork, newId, nowSeconds, privateHash } from '../util';
import {
  assertHoneypotEmpty,
  assertNoContactSpam,
  cleanText,
  invalid,
  parseCoordinate,
  parseId,
} from '../validation';

export const MAX_PHOTOS_PER_HOUSE = 40;
export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
export const MAX_THUMB_BYTES = 400 * 1024;
export const MAX_PHOTO_SIDE = 2560;
export const MAX_THUMB_SIDE = 800;
const MAX_LIST = 2000;
const DUPLICATE_RADIUS_M = 30;

/** A visible house of the same season and year within a few meters, other than `excludeId`. */
export async function findNearbyHouse(
  env: Env,
  lat: number,
  lng: number,
  season: Season,
  year: number,
  excludeId = '',
): Promise<{ id: string; title: string } | null> {
  const dLat = DUPLICATE_RADIUS_M / 111_320;
  const dLng = DUPLICATE_RADIUS_M / (111_320 * Math.max(Math.cos((lat * Math.PI) / 180), 0.01));
  return env.DB.prepare(
    `SELECT id, title FROM houses
      WHERE status = 'visible' AND season = ?5 AND season_year = ?7 AND id != ?6
        AND lat BETWEEN ?1 AND ?2 AND lng BETWEEN ?3 AND ?4 LIMIT 1`,
  )
    .bind(lat - dLat, lat + dLat, lng - dLng, lng + dLng, season, excludeId, year)
    .first<{ id: string; title: string }>();
}

interface HouseRow {
  id: string;
  title: string;
  description: string;
  address: string;
  lat: number;
  lng: number;
  rating_sum: number;
  rating_count: number;
  comment_count: number;
  photo_count: number;
  cover_photo_id: string | null;
  created_at: number;
  season: Season;
  season_year: number;
  lights_on: string | null;
  lights_off: string | null;
  view_count: number;
}

// Ranking uses a Bayesian average: a few ratings say little, so they are pulled towards a neutral score.
// A house needs many real ratings to reach the top, which makes stuffing it with fake ones expensive.

function rankingScore(row: { rating_sum: number; rating_count: number }): number {
  return Math.round(((row.rating_sum + PRIOR_RATING * PRIOR_WEIGHT) / (row.rating_count + PRIOR_WEIGHT)) * 1000) / 1000;
}

function averageRating(row: { rating_sum: number; rating_count: number }): number | null {
  return row.rating_count > 0 ? Math.round((row.rating_sum / row.rating_count) * 10) / 10 : null;
}

/** A house that can take photos, comments and ratings: visible, in the active season and of this year. */
export async function requireActiveHouse(env: Env, houseId: string): Promise<void> {
  const [house, edition] = await Promise.all([
    env.DB.prepare(`SELECT season, season_year FROM houses WHERE id = ?1 AND status = 'visible'`)
      .bind(houseId)
      .first<{ season: string; season_year: number }>(),
    currentEdition(env),
  ]);
  if (!house) throw new HttpError(404, 'not_found', 'Esta casa não existe ou foi removida.');
  if (house.season !== edition.season || house.season_year !== edition.year) {
    throw new HttpError(409, 'out_of_season', 'Esta casa não está no mapa neste momento e não aceita alterações.');
  }
}

export async function listHouses(req: Request, env: Env): Promise<Response> {
  const bboxParam = new URL(req.url).searchParams.get('bbox');
  let [minLng, minLat, maxLng, maxLat] = [-180, -90, 180, 90];
  if (bboxParam !== null) {
    const parts = bboxParam.split(',');
    if (parts.length !== 4) throw invalid('bbox', 'Área inválida.');
    minLng = parseCoordinate(parts[0], 'lng');
    minLat = parseCoordinate(parts[1], 'lat');
    maxLng = parseCoordinate(parts[2], 'lng');
    maxLat = parseCoordinate(parts[3], 'lat');
    if (minLng > maxLng || minLat > maxLat) throw invalid('bbox', 'Área inválida.');
  }
  // Only the active season's houses of this year are on the map; older ones stay in the database.
  const { season, year } = await currentEdition(env);
  const { results } = await env.DB.prepare(
    `SELECT id, title, lat, lng, rating_sum, rating_count, comment_count, photo_count, cover_photo_id, view_count
       FROM houses
      WHERE status = 'visible' AND season = ?6 AND season_year = ?7 AND lat BETWEEN ?1 AND ?2 AND lng BETWEEN ?3 AND ?4
      ORDER BY rating_count DESC, created_at DESC
      LIMIT ?5`,
  )
    .bind(minLat, maxLat, minLng, maxLng, MAX_LIST + 1, season, year)
    .all<HouseRow>();
  const truncated = results.length > MAX_LIST;
  return json(
    {
      houses: results.slice(0, MAX_LIST).map((r) => ({
        id: r.id,
        title: r.title,
        lat: r.lat,
        lng: r.lng,
        rating: averageRating(r),
        score: rankingScore(r),
        ratingCount: r.rating_count,
        commentCount: r.comment_count,
        photoCount: r.photo_count,
        views: r.view_count,
        cover: r.cover_photo_id,
      })),
      truncated,
    },
    200,
    { 'Cache-Control': 'public, max-age=15' },
  );
}

const FEATURED = 8;

/** The home page: the best rated houses of the season, or the newest while nobody has rated yet. */
export async function featuredHouses(env: Env): Promise<Response> {
  const { season, year } = await currentEdition(env);
  const card = `id, title, address, rating_sum, rating_count, photo_count, cover_photo_id`;
  const [total, rated, recent] = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS n FROM houses WHERE status = 'visible' AND season = ?1 AND season_year = ?2`).bind(season, year),
    // Same Bayesian score as the list: a single 5-star vote does not beat a well-loved house.
    env.DB.prepare(
      `SELECT ${card} FROM houses WHERE status = 'visible' AND season = ?1 AND season_year = ?5 AND rating_count > 0
        ORDER BY (rating_sum + ?2) / (rating_count + ?3) DESC, rating_count DESC LIMIT ?4`,
    ).bind(season, PRIOR_RATING * PRIOR_WEIGHT, PRIOR_WEIGHT, FEATURED, year),
    env.DB.prepare(
      `SELECT ${card} FROM houses WHERE status = 'visible' AND season = ?1 AND season_year = ?3
        ORDER BY created_at DESC, rowid DESC LIMIT ?2`,
    ).bind(season, FEATURED, year),
  ]);
  const toCard = (r: HouseRow & { address: string }) => ({
    id: r.id,
    title: r.title,
    address: r.address,
    rating: averageRating(r),
    ratingCount: r.rating_count,
    photoCount: r.photo_count,
    cover: r.cover_photo_id,
  });
  return json(
    {
      total: Number((total?.results[0] as { n?: number } | undefined)?.n ?? 0),
      topRated: ((rated?.results ?? []) as (HouseRow & { address: string })[]).map(toCard),
      recent: ((recent?.results ?? []) as (HouseRow & { address: string })[]).map(toCard),
    },
    200,
    { 'Cache-Control': 'public, max-age=60' },
  );
}

export async function getHouse(env: Env, rawId: string): Promise<Response> {
  const id = parseId(rawId);
  const house = await env.DB.prepare(
    `SELECT id, title, description, address, lat, lng, rating_sum, rating_count, comment_count, photo_count,
            cover_photo_id, created_at, season, season_year, lights_on, lights_off, view_count
       FROM houses WHERE id = ?1 AND status = 'visible'`,
  )
    .bind(id)
    .first<HouseRow>();
  if (!house) throw new HttpError(404, 'not_found', 'Esta casa não existe ou foi removida.');
  const { season, year } = await currentEdition(env);
  const current = house.season === season && house.season_year === year;

  const [photos, comments] = await env.DB.batch([
    env.DB.prepare(
      `SELECT id, width, height, kind, mime FROM photos WHERE house_id = ?1 AND status = 'visible'
        ORDER BY created_at ASC, COALESCE(sort_id, id) ASC LIMIT ?2`,
    ).bind(id, MAX_PHOTOS_PER_HOUSE),
    env.DB.prepare(
      `SELECT id, author, body, created_at, avatar, admin FROM comments WHERE house_id = ?1 AND status = 'visible'
        ORDER BY created_at DESC, id DESC LIMIT 100`,
    ).bind(id),
  ]);

  return json({
    house: {
      id: house.id,
      title: house.title,
      description: house.description,
      address: house.address,
      lat: house.lat,
      lng: house.lng,
      rating: averageRating(house),
      ratingCount: house.rating_count,
      commentCount: house.comment_count,
      photoCount: house.photo_count,
      createdAt: house.created_at,
      season: house.season,
      seasonYear: house.season_year,
      lightsOn: house.lights_on,
      lightsOff: house.lights_off,
      views: house.view_count,
      // Houses of another season or an earlier year can still be opened from an old link, but not changed.
      inSeason: current,
    },
    contest: current ? contestForHouse(await currentContest(env, season), house.id) : null,
    // Where it finished in its year's contest, also for houses of earlier years opened from old links.
    result: await houseResult(env, house.id),
    photos: (photos?.results ?? []) as { id: string; width: number; height: number; kind: string; mime: string }[],
    comments: (
      (comments?.results ?? []) as { id: string; author: string; body: string; created_at: number; avatar: number; admin: number }[]
    ).map((c) => ({ id: c.id, author: c.author, body: c.body, createdAt: c.created_at, avatar: c.avatar, admin: c.admin === 1 })),
  });
}

/** What a house page needs of the contest: the countdown, whether ratings are closed, and whether it won. */
function contestForHouse(contest: Awaited<ReturnType<typeof currentContest>>, houseId: string) {
  if (!contest) return null;
  return { year: contest.year, closesAt: contest.closesAt, closed: contest.closed, winner: contest.winner?.id === houseId };
}

interface PreparedPhoto {
  kind: 'photo' | 'video';
  mime: string;
  /** The JPEG photo, or the video clip. */
  data: Uint8Array;
  width: number;
  height: number;
  /** Always a JPEG; for a video, its first frame. */
  thumb: CleanJpeg;
  /** SHA-256 of `data`, to spot the same file sent twice. */
  hash: string;
}

export async function contentHash(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Drops files sent twice in the same request. */
function uniquePhotos(photos: PreparedPhoto[]): PreparedPhoto[] {
  const seen = new Set<string>();
  return photos.filter((p) => !seen.has(p.hash) && seen.add(p.hash));
}

/** Drops files the house already has (shown, held or waiting for review). */
async function newToHouse(env: Env, houseId: string, photos: PreparedPhoto[]): Promise<PreparedPhoto[]> {
  if (photos.length === 0) return photos;
  const { results } = await env.DB.prepare(
    `SELECT content_hash FROM photos WHERE house_id = ?1 AND status != 'deleted' AND content_hash IS NOT NULL`,
  )
    .bind(houseId)
    .all<{ content_hash: string }>();
  const existing = new Set(results.map((r) => r.content_hash));
  return photos.filter((p) => !existing.has(p.hash));
}

async function readPhotos(form: FormData): Promise<PreparedPhoto[]> {
  for (const key of form.keys()) {
    const match = /^(photo|thumb)(\d+)$/.exec(key);
    // No limit per upload beyond the house's own (and the request size): one upload can fill a house.
    if (match && Number(match[2]) >= MAX_PHOTOS_PER_HOUSE) {
      throw invalid('photos', `Máximo de ${MAX_PHOTOS_PER_HOUSE} fotos por casa.`);
    }
  }
  const photos: PreparedPhoto[] = [];
  for (let i = 0; i < MAX_PHOTOS_PER_HOUSE; i++) {
    const full = form.get(`photo${i}`);
    const thumb = form.get(`thumb${i}`);
    if (full === null && thumb === null) break;
    if (!(full instanceof File) || !(thumb instanceof File)) throw invalid('photos', 'Foto inválida.');
    if (full.size === 0 || full.size > MAX_VIDEO_BYTES || thumb.size === 0 || thumb.size > MAX_THUMB_BYTES) {
      throw invalid('photos', 'A foto é demasiado grande.');
    }
    const bytes = new Uint8Array(await full.arrayBuffer());
    const cleanThumb = sanitizeJpeg(new Uint8Array(await thumb.arrayBuffer()), MAX_THUMB_SIDE);
    if (looksLikeVideo(bytes)) {
      const video = checkVideo(bytes);
      const hash = await contentHash(video.data);
      photos.push({ kind: 'video', mime: video.mime, data: video.data, width: cleanThumb.width, height: cleanThumb.height, thumb: cleanThumb, hash });
    } else {
      if (full.size > MAX_PHOTO_BYTES) throw invalid('photos', 'A foto é demasiado grande.');
      const photo = sanitizeJpeg(bytes, MAX_PHOTO_SIDE);
      const hash = await contentHash(photo.data);
      photos.push({ kind: 'photo', mime: 'image/jpeg', data: photo.data, width: photo.width, height: photo.height, thumb: cleanThumb, hash });
    }
  }
  return photos;
}

function assertConsent(form: FormData): void {
  if (form.get('consent') !== 'yes') {
    throw invalid('consent', 'Tens de aceitar as regras para publicar.');
  }
}

async function storePhotos(
  env: Env,
  houseId: string,
  photos: PreparedPhoto[],
  creatorHash: string,
  hold = false,
): Promise<{ statements: D1PreparedStatement[]; keys: string[] }> {
  const now = nowSeconds();
  const statements: D1PreparedStatement[] = [];
  const keys: string[] = [];
  if (photos.length === 0) return { statements, keys };
  const bytes = photos.reduce((sum, p) => sum + p.data.length + p.thumb.data.length, 0);
  // Checked before any write to R2, so the free tier is never exceeded.
  await assertPhotoBudget(env, photos.length, bytes);
  statements.push(addPhotoBytes(env, bytes));
  for (const photo of photos) {
    const photoId = newId();
    const fullKey = photoKey(houseId, photoId, false);
    const thumbKey = photoKey(houseId, photoId, true);
    await env.PHOTOS.put(fullKey, photo.data, { httpMetadata: { contentType: photo.mime } });
    keys.push(fullKey);
    await env.PHOTOS.put(thumbKey, photo.thumb.data, { httpMetadata: { contentType: 'image/jpeg' } });
    keys.push(thumbKey);
    statements.push(
      env.DB.prepare(
        `INSERT INTO photos (id, house_id, width, height, bytes, thumb_bytes, creator_hash, created_at, status, pending, kind, mime,
                             content_hash)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
      ).bind(
        photoId,
        houseId,
        photo.width,
        photo.height,
        photo.data.length,
        photo.thumb.data.length,
        creatorHash,
        now,
        hold ? 'hidden' : 'visible',
        hold ? 1 : 0,
        photo.kind,
        photo.mime,
        photo.hash,
      ),
    );
  }
  return { statements, keys };
}

const mediaCount = (photos: PreparedPhoto[]) => ({
  photos: photos.filter((p) => p.kind === 'photo').length,
  videos: photos.filter((p) => p.kind === 'video').length,
});

async function commitWithPhotos(env: Env, statements: D1PreparedStatement[], keys: string[]): Promise<void> {
  try {
    await env.DB.batch(statements);
  } catch (err) {
    // The rows were not written: remove the files so nothing orphaned stays in storage.
    if (keys.length) await env.PHOTOS.delete(keys).catch(() => undefined);
    throw err;
  }
}

export async function createHouse(req: Request, env: Env): Promise<Response> {
  const form = await readMultipart(req);
  assertHoneypotEmpty(form.get('website'));

  const title = cleanText(form.get('title'), { field: 'title', label: 'Nome', min: 3, max: 80 });
  assertNoContactSpam(title, 'title');
  const description = cleanText(form.get('description'), {
    field: 'description',
    label: 'Descrição',
    min: 0,
    max: 600,
    multiline: true,
  });
  assertNoContactSpam(description, 'description');
  const address = cleanText(form.get('address'), { field: 'address', label: 'Morada', min: 0, max: 140 });
  if (/https?:\/\/|www\.|@/i.test(address)) throw invalid('address', 'Morada inválida.');
  const lat = parseCoordinate(form.get('lat'), 'lat');
  const lng = parseCoordinate(form.get('lng'), 'lng');
  const lightsOn = parseLightsOn(form.get('lightsOn'));
  const lightsOff = parseLightsOff(form.get('lightsOff'));
  assertConsent(form);
  const photos = uniquePhotos(await readPhotos(form));
  // The season and year always come from the site's active mode and the clock, never from the client.
  const { season, year } = await currentEdition(env);

  if (form.get('confirmNotDuplicate') !== 'yes') {
    const nearby = await findNearbyHouse(env, lat, lng, season, year);
    if (nearby) {
      throw new HttpError(409, 'duplicate', 'Já existe uma casa registada neste local.', { existing: nearby });
    }
  }

  // Turnstile first: requests without a valid token must not use up a shared network's limits.
  await verifyTurnstile(env, form.get('turnstileToken'), req, 'create_house');
  const ipHash = await privateHash(env, 'ip', clientNetwork(req));
  await assertNotBlocked(env, ipHash);
  await rateLimit(env, 'house', ipHash, LIMITS.createHouse);
  if (photos.length) await rateLimit(env, 'photo', ipHash, LIMITS.photos, photos.length);

  // In approval mode or during a surge the house waits for a moderator; its photos go with it.
  const hold = needsReview(title, description, address) || (await mustHoldNewContent(env));
  // Nobody types the address: the street and locality come from the point on the map.
  const place = address || (await placeName(env, lat, lng));
  const id = newId();
  const now = nowSeconds();
  const { statements, keys } = await storePhotos(env, id, photos, ipHash, hold);
  await commitWithPhotos(
    env,
    [
      env.DB.prepare(
        `INSERT INTO houses (id, title, description, address, lat, lng, season, creator_hash, created_at, updated_at, status, pending,
                             lights_on, lights_off, season_year)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?10, ?11, ?12, ?13, ?14)`,
      ).bind(id, title, description, place, lat, lng, season, ipHash, now, hold ? 'hidden' : 'visible', hold ? 1 : 0, lightsOn, lightsOff, year),
      ...statements,
      refreshHouseStats(env, id),
      logActivity(env, { action: 'house_new', houseId: id, targetId: id, detail: mediaCount(photos), network: ipHash, pending: hold }),
    ],
    keys,
  );
  return json({ id, pending: hold }, 201);
}

export async function addPhotos(req: Request, env: Env, rawId: string): Promise<Response> {
  const houseId = parseId(rawId);
  const form = await readMultipart(req);
  assertHoneypotEmpty(form.get('website'));
  assertConsent(form);
  const sent = await readPhotos(form);
  if (sent.length === 0) throw invalid('photos', 'Escolhe pelo menos uma foto.');

  await requireActiveHouse(env, houseId);
  const photos = await newToHouse(env, houseId, uniquePhotos(sent));
  if (photos.length === 0) throw invalid('photos', 'Estas fotos já estão nesta casa.');
  const counted = await env.DB.prepare(`SELECT COUNT(*) AS total FROM photos WHERE house_id = ?1 AND status != 'deleted'`)
    .bind(houseId)
    .first<{ total: number }>();
  if ((counted?.total ?? 0) + photos.length > MAX_PHOTOS_PER_HOUSE) {
    throw invalid('photos', 'Esta casa já tem o número máximo de fotos.');
  }

  await verifyTurnstile(env, form.get('turnstileToken'), req, 'add_photos');
  const ipHash = await privateHash(env, 'ip', clientNetwork(req));
  await assertNotBlocked(env, ipHash);
  await rateLimit(env, 'photo', ipHash, LIMITS.photos, photos.length);

  const hold = await mustHoldNewContent(env);
  const { statements, keys } = await storePhotos(env, houseId, photos, ipHash, hold);
  await commitWithPhotos(
    env,
    [
      ...statements,
      refreshHouseStats(env, houseId),
      logActivity(env, { action: 'photos_new', houseId, detail: mediaCount(photos), network: ipHash, pending: hold }),
    ],
    keys,
  );
  return json({ added: photos.length, pending: hold }, 201);
}

const PHOTO_PATH = /^\/photos\/([A-Za-z0-9]{12})(-t\.jpg|\.jpg|\.mp4|\.webm)$/;
const EXTENSION: Record<string, string> = { 'image/jpeg': '.jpg', 'video/mp4': '.mp4', 'video/webm': '.webm' };

export async function servePhoto(req: Request, env: Env, pathname: string): Promise<Response> {
  const match = PHOTO_PATH.exec(pathname);
  if (!match) throw new HttpError(404, 'not_found', 'Não encontrado.');
  const photoId = match[1]!;
  const thumb = match[2] === '-t.jpg';
  const row = await env.DB.prepare(
    `SELECT p.house_id, p.mime FROM photos p JOIN houses h ON h.id = p.house_id
      WHERE p.id = ?1 AND p.status = 'visible' AND h.status = 'visible'`,
  )
    .bind(photoId)
    .first<{ house_id: string; mime: string }>();
  if (!row) throw new HttpError(404, 'not_found', 'Não encontrado.');
  const contentType = thumb ? 'image/jpeg' : row.mime;
  if (!thumb && EXTENSION[row.mime] !== match[2]) throw new HttpError(404, 'not_found', 'Não encontrado.');

  // Range requests: phones (Safari above all) only play videos served in parts.
  const wantsRange = !thumb && req.headers.has('Range');
  const object = await env.PHOTOS.get(photoKey(row.house_id, photoId, thumb), {
    onlyIf: req.headers,
    ...(wantsRange ? { range: req.headers } : {}),
  });
  if (!object) throw new HttpError(404, 'not_found', 'Não encontrado.');

  const headers = new Headers({
    'Content-Type': contentType,
    'Cache-Control': 'public, max-age=3600',
    ETag: object.httpEtag,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-site',
  });
  // R2 returns an object without a body when the client's cached copy is still current.
  if (!('body' in object)) return new Response(null, { status: 304, headers });
  const range = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (wantsRange && range) {
    const offset = range.suffix !== undefined ? Math.max(0, object.size - range.suffix) : (range.offset ?? 0);
    const length = range.suffix !== undefined ? object.size - offset : (range.length ?? object.size - offset);
    headers.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set('Content-Length', String(length));
    return new Response(object.body, { status: 206, headers });
  }
  return new Response(object.body, { headers });
}
