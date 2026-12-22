import type { Env } from '../env';
import { verifyAccessJwt } from '../access';
import { addPhotoBytes, assertPhotoBudget, photoBudget, releasePhotoBytes } from '../budget';
import { HttpError, json, readJson, readMultipart } from '../http';
import { sanitizeJpeg } from '../images';
import { LIMITS, rateLimit } from '../ratelimit';
import { getSettings, isSeason, logAdmin, SEASONS, setSetting } from '../settings';
import { photoKey, refreshHouseStats } from '../stats';
import { clientNetwork, ID_PATTERN, newId, nowSeconds, privateHash } from '../util';
import { cleanText, invalid, parseCoordinate, parseId } from '../validation';
import { contentHash, findNearbyHouse, MAX_PHOTO_BYTES, MAX_PHOTO_SIDE, MAX_THUMB_BYTES, MAX_THUMB_SIDE } from './houses';
import { placeName } from '../geocode';
import { nextSeasonSwitch } from '../calendar';
import { seasonYear } from '../contest';
import { parseLightsOff, parseLightsOn } from '../hours';
import { ADMIN_CREATOR, parseTargetType, TARGET_TABLE } from './interactions';

const HASH_PATTERN = /^[0-9a-f]{64}$/;
const EMAIL_PATTERN = /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i;

/**
 * Admin sits behind Cloudflare Access. The Worker checks the Access token itself (so addresses
 * Access does not cover, such as workers.dev, stay closed) and only lets in the emails listed in
 * ADMIN_EMAILS, so a loose Access policy cannot open it either. Missing configuration keeps admin off.
 */
export async function requireAdmin(req: Request, env: Env): Promise<void> {
  const team = env.ACCESS_TEAM_DOMAIN?.trim() ?? '';
  const audience = env.ACCESS_AUD?.trim() ?? '';
  const allowed = (env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (!team || !audience || allowed.length === 0) throw new HttpError(404, 'not_found', 'Não encontrado.');

  const email = await verifyAccessJwt(req.headers.get('Cf-Access-Jwt-Assertion') ?? '', team, audience);
  if (!allowed.includes(email.toLowerCase())) throw new HttpError(403, 'forbidden', 'Acesso negado.');
}

// ---------- overview ----------

export async function adminStats(env: Env): Promise<Response> {
  const day = nowSeconds() - 86400;
  const pending = (table: string) =>
    `(SELECT COUNT(*) FROM ${table} WHERE status = 'visible' AND report_count > reviewed_reports)`;
  const hidden = (table: string) => `(SELECT COUNT(*) FROM ${table} WHERE status = 'hidden' AND pending = 0)`;
  const waiting = (table: string) => `(SELECT COUNT(*) FROM ${table} WHERE status = 'hidden' AND pending = 1)`;
  const [seasons, totals] = await env.DB.batch([
    env.DB.prepare(
      `SELECT season,
              SUM(status = 'visible') AS visible,
              SUM(status = 'hidden') AS hidden,
              SUM(CASE WHEN status = 'visible' THEN photo_count ELSE 0 END) AS photos,
              SUM(CASE WHEN status = 'visible' THEN comment_count ELSE 0 END) AS comments,
              SUM(CASE WHEN status = 'visible' THEN rating_count ELSE 0 END) AS ratings
         FROM houses GROUP BY season`,
    ),
    env.DB.prepare(
      `SELECT ${pending('houses')} + ${pending('photos')} + ${pending('comments')} AS pending_reports,
              ${hidden('houses')} + ${hidden('photos')} + ${hidden('comments')} AS hidden_items,
              ${waiting('houses')} + ${waiting('photos')} + ${waiting('comments')} AS pending_items,
              (SELECT COUNT(DISTINCT house_id) FROM ratings WHERE held = 1) AS held_rating_houses,
              (SELECT COUNT(*) FROM houses WHERE created_at > ?1) AS houses_24h,
              (SELECT COUNT(*) FROM photos WHERE created_at > ?1) AS photos_24h,
              (SELECT COUNT(*) FROM comments WHERE created_at > ?1) AS comments_24h,
              (SELECT COUNT(*) FROM reports WHERE created_at > ?1) AS reports_24h,
              (SELECT COUNT(*) FROM blocked_networks) AS blocked_networks`,
    ).bind(day),
  ]);
  const bySeason = Object.fromEntries(
    SEASONS.map((s) => [s, { visible: 0, hidden: 0, photos: 0, comments: 0, ratings: 0 }]),
  ) as Record<string, Record<string, number>>;
  for (const row of (seasons?.results ?? []) as Record<string, number | string>[]) {
    bySeason[String(row.season)] = {
      visible: Number(row.visible ?? 0),
      hidden: Number(row.hidden ?? 0),
      photos: Number(row.photos ?? 0),
      comments: Number(row.comments ?? 0),
      ratings: Number(row.ratings ?? 0),
    };
  }
  return json({
    settings: await getSettings(env),
    seasons: bySeason,
    totals: totals?.results[0] ?? {},
    budget: await photoBudget(env),
  });
}

// ---------- reports queue ----------

type View = 'reported' | 'pending' | 'hidden' | 'recent';

export async function adminQueue(req: Request, env: Env): Promise<Response> {
  const view = new URL(req.url).searchParams.get('view') ?? 'reported';
  const where: Record<View, string> = {
    // Reports that arrived after the last review.
    reported: `t.status = 'visible' AND t.report_count > t.reviewed_reports`,
    pending: `t.status = 'hidden' AND t.pending = 1`,
    hidden: `t.status = 'hidden' AND t.pending = 0`,
    recent: `t.status != 'deleted' AND t.created_at > ${nowSeconds() - 7 * 86400}`,
  };
  if (!Object.hasOwn(where, view)) throw invalid('view', 'Vista inválida.');
  const filter = where[view as View];

  const extra = (type: string) =>
    `(SELECT GROUP_CONCAT(reason) FROM reports r WHERE r.target_type = '${type}' AND r.target_id = t.id) AS reasons,
     (SELECT json_group_array(json_object('reason', r.reason, 'text', r.details, 'at', r.created_at)) FROM reports r
       WHERE r.target_type = '${type}' AND r.target_id = t.id AND r.details != '') AS report_details,
     EXISTS (SELECT 1 FROM reports r WHERE r.target_type = '${type}' AND r.target_id = t.id AND r.reason = 'other'
             AND r.reviewed = 0) AS owner_request,
     t.pending,
     EXISTS (SELECT 1 FROM blocked_networks b WHERE b.network_hash = t.creator_hash) AS blocked,
     substr(t.creator_hash, 1, 8) AS network`;
  const [houses, photos, comments] = await env.DB.batch([
    env.DB.prepare(
      `SELECT t.id, t.id AS house_id, t.title, t.description, t.address, t.lat, t.lng, t.season, t.status,
              t.approved, t.report_count, t.created_at, ${extra('house')}
         FROM houses t WHERE ${filter} ORDER BY owner_request DESC, t.created_at DESC LIMIT 100`,
    ),
    env.DB.prepare(
      `SELECT t.id, t.house_id, h.title, h.season, t.kind, t.status, t.approved, t.report_count, t.created_at, ${extra('photo')}
         FROM photos t JOIN houses h ON h.id = t.house_id WHERE ${filter} ORDER BY owner_request DESC, t.created_at DESC LIMIT 100`,
    ),
    env.DB.prepare(
      `SELECT t.id, t.house_id, h.title, h.season, t.author, t.body, t.status, t.approved, t.report_count, t.created_at,
              ${extra('comment')}
         FROM comments t JOIN houses h ON h.id = t.house_id WHERE ${filter} ORDER BY owner_request DESC, t.created_at DESC LIMIT 100`,
    ),
  ]);
  return json({ houses: houses?.results ?? [], photos: photos?.results ?? [], comments: comments?.results ?? [] });
}

export async function adminPhoto(env: Env, photoId: string, thumb: boolean): Promise<Response> {
  if (!ID_PATTERN.test(photoId)) throw new HttpError(404, 'not_found', 'Não encontrado.');
  const row = await env.DB.prepare(`SELECT house_id, mime FROM photos WHERE id = ?1 AND status != 'deleted'`)
    .bind(photoId)
    .first<{ house_id: string; mime: string }>();
  if (!row) throw new HttpError(404, 'not_found', 'Não encontrado.');
  const object = await env.PHOTOS.get(photoKey(row.house_id, photoId, thumb));
  if (!object) throw new HttpError(404, 'not_found', 'Não encontrado.');
  return new Response(object.body, {
    headers: {
      'Content-Type': thumb ? 'image/jpeg' : row.mime,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  });
}

export async function adminModerate(req: Request, env: Env): Promise<Response> {
  const body = await readJson(req);
  const { id, action } = body;
  const type = parseTargetType(body.type);
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw invalid('id', 'Id inválido.');
  if (action !== 'hide' && action !== 'show' && action !== 'delete') throw invalid('action', 'Ação inválida.');
  const table = TARGET_TABLE[type];

  const target = await env.DB.prepare(
    `SELECT ${type === 'house' ? 'id' : 'house_id'} AS house_id FROM ${table} WHERE id = ?1 AND status != 'deleted'`,
  )
    .bind(id)
    .first<{ house_id: string }>();
  if (!target) throw new HttpError(404, 'not_found', 'Não encontrado.');
  const houseId = target.house_id;

  const statements: D1PreparedStatement[] = [];
  let keysToDelete: string[] = [];
  if (action === 'hide') {
    statements.push(env.DB.prepare(`UPDATE ${table} SET status = 'hidden', approved = 0, pending = 0 WHERE id = ?1`).bind(id));
  } else if (action === 'show') {
    // Reports the moderator rejects count against the networks that sent them.
    statements.push(
      env.DB.prepare(
        `INSERT INTO reporter_strikes (reporter_hash, strikes, updated_at)
         SELECT reporter_hash, 1, ?3 FROM reports
          WHERE target_type = ?1 AND target_id = ?2 AND reviewed = 0 AND reason IN ('inappropriate', 'people', 'spam')
         ON CONFLICT (reporter_hash) DO UPDATE SET strikes = strikes + 1, updated_at = excluded.updated_at`,
      ).bind(type, id, nowSeconds()),
    );
    // Approved after reports: they stay on record, but no longer hide the item on their own.
    // Approving held content alone does not protect it from future reports.
    statements.push(
      env.DB.prepare(
        `UPDATE ${table} SET status = 'visible', pending = 0, approved = CASE WHEN report_count > 0 THEN 1 ELSE approved END,
                reviewed_reports = report_count WHERE id = ?1`,
      ).bind(id),
    );
  } else {
    // Delete: rows are kept as 'deleted' for the record; photo files are removed for good.
    const photoRows =
      type === 'house'
        ? (await env.DB.prepare(`SELECT id FROM photos WHERE house_id = ?1`).bind(id).all<{ id: string }>()).results
        : type === 'photo'
          ? [{ id }]
          : [];
    keysToDelete = photoRows.flatMap((p) => [photoKey(houseId, p.id, false), photoKey(houseId, p.id, true)]);
    if (type !== 'comment') statements.push(releasePhotoBytes(env, type === 'house' ? 'house_id = ?1' : 'id = ?1', id));
    statements.push(env.DB.prepare(`UPDATE ${table} SET status = 'deleted' WHERE id = ?1`).bind(id));
    if (type === 'house') {
      statements.push(
        env.DB.prepare(`UPDATE photos SET status = 'deleted' WHERE house_id = ?1`).bind(id),
        env.DB.prepare(`UPDATE comments SET status = 'deleted' WHERE house_id = ?1`).bind(id),
      );
    }
  }
  statements.push(
    env.DB.prepare(`UPDATE reports SET reviewed = 1 WHERE target_type = ?1 AND target_id = ?2`).bind(type, id),
    refreshHouseStats(env, houseId),
    logAdmin(env, action, type, id),
  );
  // Database first: if it fails nothing changed; files are removed only once the rows say 'deleted'.
  await env.DB.batch(statements);
  await deletePhotoFiles(env, keysToDelete);
  return json({ ok: true });
}

async function deletePhotoFiles(env: Env, keys: string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += 1000) await env.PHOTOS.delete(keys.slice(i, i + 1000));
}

// ---------- houses ----------

const STATUSES = new Set(['visible', 'hidden', 'deleted', 'all']);
const PAGE_SIZE = 50;

/** Every photo and clip of one house that is not deleted, hidden ones too, in the order the house shows them. */
export async function adminHousePhotos(env: Env, rawId: string): Promise<Response> {
  const houseId = parseId(rawId);
  const { results } = await env.DB.prepare(
    `SELECT t.id, t.house_id, t.kind, t.width, t.height, t.status, t.pending, t.approved, t.report_count, t.created_at,
            (SELECT GROUP_CONCAT(reason) FROM reports r WHERE r.target_type = 'photo' AND r.target_id = t.id) AS reasons,
            (SELECT json_group_array(json_object('reason', r.reason, 'text', r.details, 'at', r.created_at)) FROM reports r
              WHERE r.target_type = 'photo' AND r.target_id = t.id AND r.details != '') AS report_details,
            EXISTS (SELECT 1 FROM blocked_networks b WHERE b.network_hash = t.creator_hash) AS blocked,
            substr(t.creator_hash, 1, 8) AS network
       FROM photos t WHERE t.house_id = ?1 AND t.status != 'deleted'
      ORDER BY t.created_at ASC, COALESCE(t.sort_id, t.id) ASC LIMIT 100`,
  )
    .bind(houseId)
    .all();
  return json({ photos: results });
}

/**
 * Replaces a photo with a rotated copy the admin's browser made (full size and thumbnail).
 * The copy gets a new id, so cached copies of the old address do not linger; it keeps the
 * original's place, state and reports, and the old files are removed.
 */
export async function adminRotatePhoto(req: Request, env: Env, rawId: string): Promise<Response> {
  const photoId = parseId(rawId);
  const old = await env.DB.prepare(
    `SELECT house_id, kind, status, pending, approved, report_count, reviewed_reports, creator_hash, created_at,
            COALESCE(sort_id, id) AS sort_id, release_at
       FROM photos WHERE id = ?1 AND status != 'deleted'`,
  )
    .bind(photoId)
    .first<{
      house_id: string;
      kind: string;
      status: string;
      pending: number;
      approved: number;
      report_count: number;
      reviewed_reports: number;
      creator_hash: string;
      created_at: number;
      sort_id: string;
      release_at: number | null;
    }>();
  if (!old) throw new HttpError(404, 'not_found', 'Não encontrado.');
  if (old.kind !== 'photo') throw invalid('id', 'Só as fotos podem ser rodadas.');

  const form = await readMultipart(req);
  const full = form.get('photo');
  const thumb = form.get('thumb');
  if (!(full instanceof File) || !(thumb instanceof File)) throw invalid('photo', 'Foto inválida.');
  if (full.size === 0 || full.size > MAX_PHOTO_BYTES || thumb.size === 0 || thumb.size > MAX_THUMB_BYTES) {
    throw invalid('photo', 'A foto é demasiado grande.');
  }
  const photo = sanitizeJpeg(new Uint8Array(await full.arrayBuffer()), MAX_PHOTO_SIDE);
  const small = sanitizeJpeg(new Uint8Array(await thumb.arrayBuffer()), MAX_THUMB_SIDE);
  const bytes = photo.data.length + small.data.length;
  await assertPhotoBudget(env, 1, bytes);

  const newPhotoId = newId();
  const newKeys = [photoKey(old.house_id, newPhotoId, false), photoKey(old.house_id, newPhotoId, true)];
  await env.PHOTOS.put(newKeys[0]!, photo.data, { httpMetadata: { contentType: 'image/jpeg' } });
  await env.PHOTOS.put(newKeys[1]!, small.data, { httpMetadata: { contentType: 'image/jpeg' } });
  try {
    await env.DB.batch([
      // Released before the old row is marked deleted (see releasePhotoBytes).
      releasePhotoBytes(env, 'id = ?1', photoId),
      addPhotoBytes(env, bytes),
      env.DB.prepare(
        `INSERT INTO photos (id, house_id, width, height, bytes, thumb_bytes, creator_hash, created_at, status, pending, approved,
                             report_count, reviewed_reports, kind, mime, content_hash, sort_id, release_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'photo', 'image/jpeg', ?14, ?15, ?16)`,
      ).bind(
        newPhotoId,
        old.house_id,
        photo.width,
        photo.height,
        photo.data.length,
        small.data.length,
        old.creator_hash,
        old.created_at,
        old.status,
        old.pending,
        old.approved,
        old.report_count,
        old.reviewed_reports,
        await contentHash(photo.data),
        old.sort_id,
        old.release_at,
      ),
      env.DB.prepare(`UPDATE reports SET target_id = ?2 WHERE target_type = 'photo' AND target_id = ?1`).bind(photoId, newPhotoId),
      env.DB.prepare(`UPDATE photos SET status = 'deleted' WHERE id = ?1`).bind(photoId),
      refreshHouseStats(env, old.house_id),
      logAdmin(env, 'rotate', 'photo', newPhotoId, `antes ${photoId}`),
    ]);
  } catch (err) {
    await env.PHOTOS.delete(newKeys);
    throw err;
  }
  await env.PHOTOS.delete([photoKey(old.house_id, photoId, false), photoKey(old.house_id, photoId, true)]);
  return json({ id: newPhotoId, width: photo.width, height: photo.height });
}

/** Every comment on one house that is not deleted, hidden ones too, newest first: to remove old ones nobody reported. */
export async function adminHouseComments(env: Env, rawId: string): Promise<Response> {
  const houseId = parseId(rawId);
  const { results } = await env.DB.prepare(
    `SELECT t.id, t.house_id, t.author, t.body, t.status, t.pending, t.approved, t.report_count, t.created_at, t.admin,
            (SELECT GROUP_CONCAT(reason) FROM reports r WHERE r.target_type = 'comment' AND r.target_id = t.id) AS reasons,
            (SELECT json_group_array(json_object('reason', r.reason, 'text', r.details, 'at', r.created_at)) FROM reports r
              WHERE r.target_type = 'comment' AND r.target_id = t.id AND r.details != '') AS report_details,
            EXISTS (SELECT 1 FROM blocked_networks b WHERE b.network_hash = t.creator_hash) AS blocked,
            substr(t.creator_hash, 1, 8) AS network
       FROM comments t WHERE t.house_id = ?1 AND t.status != 'deleted'
      ORDER BY t.created_at DESC, t.id DESC LIMIT 500`,
  )
    .bind(houseId)
    .all();
  return json({ comments: results });
}

export async function adminHouses(req: Request, env: Env): Promise<Response> {
  const params = new URL(req.url).searchParams;
  const q = (params.get('q') ?? '').trim().slice(0, 80);
  const season = params.get('season') ?? 'all';
  const status = params.get('status') ?? 'visible';
  const offset = Math.max(0, Math.min(100_000, Number.parseInt(params.get('offset') ?? '0', 10) || 0));
  if (season !== 'all' && !isSeason(season)) throw invalid('season', 'Época inválida.');
  if (!STATUSES.has(status)) throw invalid('status', 'Estado inválido.');

  const conditions: string[] = [];
  const binds: (string | number)[] = [];
  if (status !== 'all') {
    binds.push(status);
    conditions.push(`status = ?${binds.length}`);
  }
  if (season !== 'all') {
    binds.push(season);
    conditions.push(`season = ?${binds.length}`);
  }
  if (q) {
    // LIKE wildcards typed by the admin are matched literally. A 12-character word may be an id or part of a title.
    binds.push(`%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    const like = binds.length;
    binds.push(q);
    conditions.push(`(id = ?${binds.length} OR title LIKE ?${like} ESCAPE '\\' OR address LIKE ?${like} ESCAPE '\\')`);
  }
  binds.push(PAGE_SIZE + 1, offset);
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const { results } = await env.DB.prepare(
    `SELECT id, title, description, address, lat, lng, season, season_year, status, approved, report_count, rating_sum, rating_count,
            lights_on, lights_off, view_count, comment_count, photo_count, cover_photo_id, created_at, substr(creator_hash, 1, 8) AS network,
            EXISTS (SELECT 1 FROM blocked_networks b WHERE b.network_hash = houses.creator_hash) AS blocked
       FROM houses ${where}
      ORDER BY created_at DESC
      LIMIT ?${binds.length - 1} OFFSET ?${binds.length}`,
  )
    .bind(...binds)
    .all();
  return json({ houses: results.slice(0, PAGE_SIZE), more: results.length > PAGE_SIZE, offset });
}

export async function adminUpdateHouse(req: Request, env: Env, rawId: string): Promise<Response> {
  const id = parseId(rawId);
  const body = await readJson(req);
  const title = cleanText(body.title, { field: 'title', label: 'Nome', min: 3, max: 80 });
  const description = cleanText(body.description, { field: 'description', label: 'Descrição', min: 0, max: 600, multiline: true });
  const address = cleanText(body.address, { field: 'address', label: 'Morada', min: 0, max: 140 });
  const lat = parseCoordinate(body.lat, 'lat');
  const lng = parseCoordinate(body.lng, 'lng');
  const lightsOn = parseLightsOn(body.lightsOn);
  const lightsOff = parseLightsOff(body.lightsOff);
  if (!isSeason(body.season)) throw invalid('season', 'Época inválida.');
  const season = body.season;
  // A house keeps the year it was registered in; moving it to the other season puts it in that season's year.
  const created = await env.DB.prepare(`SELECT created_at FROM houses WHERE id = ?1`).bind(id).first<{ created_at: number }>();
  if (!created) throw new HttpError(404, 'not_found', 'Não encontrado.');
  const year = seasonYear(season, created.created_at);
  if (body.confirmNotDuplicate !== true) {
    const nearby = await findNearbyHouse(env, lat, lng, season, year, id);
    if (nearby) throw new HttpError(409, 'duplicate', `Já existe outra casa neste local: ${nearby.title}.`, { existing: nearby });
  }

  const result = await env.DB.prepare(
    `UPDATE houses SET title = ?2, description = ?3, address = ?4, lat = ?5, lng = ?6, season = ?7, updated_at = ?8,
                       lights_on = ?9, lights_off = ?10, season_year = ?11
      WHERE id = ?1 AND status != 'deleted'`,
  )
    // An emptied address is filled again from the point on the map.
    .bind(id, title, description, address || (await placeName(env, lat, lng)), lat, lng, season, nowSeconds(), lightsOn, lightsOff, year)
    .run();
  if ((result.meta.changes ?? 0) === 0) throw new HttpError(404, 'not_found', 'Não encontrado.');
  // An edit (for example fixing the location) settles the reports on the house.
  await env.DB.batch([
    env.DB.prepare(`UPDATE reports SET reviewed = 1 WHERE target_type = 'house' AND target_id = ?1`).bind(id),
    logAdmin(env, 'edit', 'house', id, title),
  ]);
  return json({ ok: true });
}

// ---------- blocked networks ----------

export async function adminBlock(req: Request, env: Env): Promise<Response> {
  const body = await readJson(req);
  const type = parseTargetType(body.type);
  if (typeof body.id !== 'string' || !ID_PATTERN.test(body.id)) throw invalid('id', 'Id inválido.');
  const reason = cleanText(body.reason, { field: 'reason', label: 'Motivo', min: 0, max: 200 });
  const hideAll = body.hideAll === true;

  const row = await env.DB.prepare(`SELECT creator_hash FROM ${TARGET_TABLE[type]} WHERE id = ?1`)
    .bind(body.id)
    .first<{ creator_hash: string }>();
  if (!row) throw new HttpError(404, 'not_found', 'Não encontrado.');
  const hash = row.creator_hash;
  if (hash === ADMIN_CREATOR) throw invalid('id', 'Este conteúdo é do admin.');

  const statements: D1PreparedStatement[] = [
    env.DB.prepare(`INSERT OR IGNORE INTO blocked_networks (network_hash, reason, created_at) VALUES (?1, ?2, ?3)`).bind(
      hash,
      reason,
      nowSeconds(),
    ),
    logAdmin(env, hideAll ? 'block_hide_all' : 'block', type, body.id, reason),
  ];
  let hidden = 0;
  if (hideAll) {
    // Everything this network published goes out of sight; counters are refreshed for every house touched.
    const affected = await env.DB.prepare(
      `SELECT id FROM houses WHERE creator_hash = ?1 AND status = 'visible'
       UNION SELECT house_id FROM photos WHERE creator_hash = ?1 AND status = 'visible'
       UNION SELECT house_id FROM comments WHERE creator_hash = ?1 AND status = 'visible'`,
    )
      .bind(hash)
      .all<{ id: string }>();
    for (const table of ['houses', 'photos', 'comments']) {
      statements.push(
        env.DB.prepare(`UPDATE ${table} SET status = 'hidden', approved = 0 WHERE creator_hash = ?1 AND status = 'visible'`).bind(hash),
      );
    }
    for (const house of affected.results) statements.push(refreshHouseStats(env, house.id));
    hidden = affected.results.length;
  }
  await env.DB.batch(statements);
  return json({ ok: true, housesTouched: hidden });
}

export async function adminBlocks(env: Env): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT b.network_hash AS hash, substr(b.network_hash, 1, 8) AS network, b.reason, b.created_at,
            (SELECT COUNT(*) FROM houses WHERE creator_hash = b.network_hash) AS houses,
            (SELECT COUNT(*) FROM photos WHERE creator_hash = b.network_hash) AS photos,
            (SELECT COUNT(*) FROM comments WHERE creator_hash = b.network_hash) AS comments
       FROM blocked_networks b ORDER BY b.created_at DESC LIMIT 200`,
  ).all();
  return json({ blocks: results });
}

export async function adminUnblock(req: Request, env: Env): Promise<Response> {
  const body = await readJson(req);
  if (typeof body.hash !== 'string' || !HASH_PATTERN.test(body.hash)) throw invalid('hash', 'Pedido inválido.');
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM blocked_networks WHERE network_hash = ?1`).bind(body.hash),
    logAdmin(env, 'unblock', 'network', body.hash.slice(0, 8)),
  ]);
  return json({ ok: true });
}

// ---------- settings and log ----------

export async function adminSettings(env: Env): Promise<Response> {
  return json({ settings: await getSettings(env) });
}

export async function adminUpdateSettings(req: Request, env: Env): Promise<Response> {
  const body = await readJson(req);
  const statements: D1PreparedStatement[] = [];
  const changes: string[] = [];
  if (body.season !== undefined) {
    if (body.season !== 'auto' && !isSeason(body.season)) throw invalid('season', 'Época inválida.');
    // A manual choice lasts until the calendar's next change, so a forgotten one never costs a season.
    if (body.season === 'auto') statements.push(setSetting(env, 'season_until', '0'));
    else statements.push(setSetting(env, 'season', body.season), setSetting(env, 'season_until', String(nextSeasonSwitch(nowSeconds()))));
    changes.push(`season=${body.season}`);
  }
  if (body.reportThreshold !== undefined) {
    const n = body.reportThreshold;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 50) {
      throw invalid('reportThreshold', 'Escolhe um número entre 1 e 50.');
    }
    statements.push(setSetting(env, 'report_threshold', String(n)));
    changes.push(`reportThreshold=${n}`);
  }
  if (body.contactEmail !== undefined) {
    const email = typeof body.contactEmail === 'string' ? body.contactEmail.trim() : null;
    if (email === null || (email !== '' && (email.length > 120 || !EMAIL_PATTERN.test(email)))) {
      throw invalid('contactEmail', 'Email inválido.');
    }
    statements.push(setSetting(env, 'contact_email', email));
    changes.push(`contactEmail=${email ? 'set' : 'cleared'}`);
  }
  if (body.moderation !== undefined) {
    if (body.moderation !== 'open' && body.moderation !== 'review') throw invalid('moderation', 'Modo inválido.');
    statements.push(setSetting(env, 'moderation', body.moderation));
    changes.push(`moderation=${body.moderation}`);
  }
  if (body.surgeLimit !== undefined) {
    const n = body.surgeLimit;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 10_000) {
      throw invalid('surgeLimit', 'Escolhe um número entre 0 e 10000.');
    }
    statements.push(setSetting(env, 'surge_limit', String(n)));
    changes.push(`surgeLimit=${n}`);
  }
  if (body.endSurge === true) {
    // Only what comes after this moment counts towards the next surge.
    statements.push(setSetting(env, 'surge_until', '0'), setSetting(env, 'surge_reset_at', String(nowSeconds())));
    changes.push('surge=off');
  }
  if (statements.length === 0) throw invalid('settings', 'Nada para alterar.');
  statements.push(logAdmin(env, 'settings', '', '', changes.join(', ')));
  await env.DB.batch(statements);
  return json({ settings: await getSettings(env) });
}

export async function adminLog(req: Request, env: Env): Promise<Response> {
  const offset = Math.max(0, Number.parseInt(new URL(req.url).searchParams.get('offset') ?? '0', 10) || 0);
  const { results } = await env.DB.prepare(
    `SELECT id, action, target_type, target_id, detail, created_at FROM admin_log
      ORDER BY id DESC LIMIT ?1 OFFSET ?2`,
  )
    .bind(PAGE_SIZE + 1, offset)
    .all();
  return json({ entries: results.slice(0, PAGE_SIZE), more: results.length > PAGE_SIZE, offset });
}

// ---------- held ratings ----------

/** Houses whose ratings came in a burst and wait for a decision. */
export async function adminHeldRatings(env: Env): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT h.id, h.title, h.season, h.status, h.rating_sum, h.rating_count,
            COUNT(*) AS held_count, ROUND(AVG(r.stars), 1) AS held_average,
            COUNT(DISTINCT r.network_hash) AS held_networks, MIN(r.updated_at) AS first_at, MAX(r.updated_at) AS last_at
       FROM ratings r JOIN houses h ON h.id = r.house_id
      WHERE r.held = 1
      GROUP BY h.id ORDER BY last_at DESC LIMIT 100`,
  ).all();
  return json({ houses: results });
}

export async function adminDecideRatings(req: Request, env: Env): Promise<Response> {
  const body = await readJson(req);
  const houseId = parseId(body.houseId);
  if (body.action !== 'accept' && body.action !== 'discard') throw invalid('action', 'Ação inválida.');
  const change =
    body.action === 'accept'
      ? env.DB.prepare(`UPDATE ratings SET held = 0 WHERE house_id = ?1 AND held = 1`).bind(houseId)
      : env.DB.prepare(`DELETE FROM ratings WHERE house_id = ?1 AND held = 1`).bind(houseId);
  const [result] = await env.DB.batch([change, refreshHouseStats(env, houseId)]);
  const changed = result?.meta.changes ?? 0;
  if (changed > 0) await logAdmin(env, `ratings_${body.action}`, 'house', houseId, `${changed}`).run();
  return json({ ok: true, changed });
}
