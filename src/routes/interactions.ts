import { waitUntil } from 'cloudflare:workers';
import type { Env } from '../env';
import { HttpError, json, readJson } from '../http';
import {
  EXTRA_REPORTS_FOR_HOUSE,
  MAX_REPORTER_STRIKES,
  STRIKE_EXPIRY_SECONDS,
  holdNewContent,
  needsReview,
  releaseAt,
  normalizeForFilter,
  RATING_BURST_PER_HOUR,
} from '../abuse';
import { logActivity } from '../activity';
import { logAdmin } from '../settings';
import { emailOwnerRequest } from '../notify';
import { LIMITS, rateLimit } from '../ratelimit';
import { assertNotBlocked, getSettings } from '../settings';
import { refreshHouseStats } from '../stats';
import { assertRatingsOpen } from '../contest';
import { requireActiveHouse } from './houses';
import { verifyTurnstile } from '../turnstile';
import { clientIp, clientNetwork, ID_PATTERN, newId, nowSeconds, privateHash, sha256Hex, wideNetworkOf } from '../util';
import { assertHoneypotEmpty, assertNoContactSpam, assertNoLinks, cleanText, invalid, parseId } from '../validation';

/** Different devices on one network (a family, an office, a mobile carrier's shared IP) may each rate a house, up to this many. */
export const MAX_RATINGS_PER_NETWORK = 3;
/** Short comments ("Lindo!") are common: only longer repeats from one network count as spam. */
const DEDUPE_MIN_LENGTH = 20;
/** Each comment shows one of this many characters (elves at Christmas, Halloween figures), drawn when it is saved. */
export const COMMENT_AVATARS = 20;

function randomAvatar(): number {
  // 256 is not a multiple of 20: drop the top bytes so every character is equally likely.
  for (;;) {
    const b = crypto.getRandomValues(new Uint8Array(1))[0] ?? 255;
    if (b < 240) return b % COMMENT_AVATARS;
  }
}
/** The name shown on the admin's comments. Visitors cannot use it or anything that reads like it. */
export const ADMIN_AUTHOR = 'Admin';
/** Stands in for the network hash on admin comments, so they are never counted as a visitor's network. */
export const ADMIN_CREATOR = 'admin';
/** Matched on the name without accents, letter swaps, spaces or punctuation, so "A.d.m.1.n" counts too. */
const RESERVED_NAME = /admin|moderador/;

export function isReservedAuthor(name: string): boolean {
  return RESERVED_NAME.test(normalizeForFilter(name).replace(/[^a-z]/g, ''));
}

const DEVICE_ID = /^[A-Za-z0-9-]{16,64}$/;
/** Optional text a person adds to a report; only the admin sees it. */
export const REPORT_DETAILS_MAX = 300;
const REPORT_REASONS = new Set(['inappropriate', 'people', 'not_seasonal', 'spam', 'wrong_location', 'other']);

export const TARGET_TABLE = { house: 'houses', photo: 'photos', comment: 'comments' } as const;
export type TargetType = keyof typeof TARGET_TABLE;

export function parseTargetType(value: unknown): TargetType {
  if (typeof value !== 'string' || !Object.hasOwn(TARGET_TABLE, value)) throw invalid('type', 'Pedido inválido.');
  return value as TargetType;
}

export async function addComment(req: Request, env: Env, rawId: string): Promise<Response> {
  const houseId = parseId(rawId);
  const body = await readJson(req);
  assertHoneypotEmpty(body.website);
  const author = cleanText(body.author, { field: 'author', label: 'Nome', min: 0, max: 40 }) || 'Anónimo';
  assertNoContactSpam(author, 'author');
  if (isReservedAuthor(author)) throw invalid('author', 'Esse nome está reservado. Escolhe outro.');
  const text = cleanText(body.body, { field: 'body', label: 'Comentário', min: 2, max: 500, multiline: true });
  assertNoContactSpam(text, 'body');
  await requireActiveHouse(env, houseId);

  const ipHash = await privateHash(env, 'ip', clientNetwork(req));
  const bodyHash = await sha256Hex(text.toLowerCase().replace(/\s+/g, ' '));
  const now = nowSeconds();
  // Long texts once a day anywhere; short ones ("Lindo!") may repeat, but not on the same house.
  const repeated = await env.DB.prepare(
    `SELECT 1 AS dup FROM comments
      WHERE creator_hash = ?1 AND body_hash = ?2 AND created_at > ?3 AND status != 'deleted'
        AND (?4 OR house_id = ?5)
      LIMIT 1`,
  )
    .bind(ipHash, bodyHash, now - 86400, [...text].length >= DEDUPE_MIN_LENGTH ? 1 : 0, houseId)
    .first();
  if (repeated) throw new HttpError(409, 'duplicate', 'Este comentário já foi publicado.');

  await verifyTurnstile(env, body.turnstileToken, req, 'comment');
  await assertNotBlocked(env, ipHash);
  await rateLimit(env, 'comment', ipHash, LIMITS.comment);

  // Insults, approval mode or a surge: the comment waits instead of being refused.
  const hold = needsReview(author, text) ? 'review' : await holdNewContent(env);
  const id = newId();
  const avatar = randomAvatar();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO comments (id, house_id, author, body, body_hash, creator_hash, created_at, status, pending, avatar, release_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
    ).bind(id, houseId, author, text, bodyHash, ipHash, now, hold ? 'hidden' : 'visible', hold ? 1 : 0, avatar, releaseAt(hold)),
    refreshHouseStats(env, houseId),
    logActivity(env, { action: 'comment_new', houseId, targetId: id, detail: { author, text: text.slice(0, 200) }, network: ipHash, pending: hold !== null }),
  ]);
  return json({ comment: { id, author, body: text, createdAt: now, avatar }, pending: hold !== null }, 201);
}

/** A comment from the admin board: no Turnstile or limits, shown at once as "Admin" with the admin's character. */
export async function addAdminComment(req: Request, env: Env, rawId: string): Promise<Response> {
  const houseId = parseId(rawId);
  const body = await readJson(req);
  const text = cleanText(body.body, { field: 'body', label: 'Comentário', min: 2, max: 500, multiline: true });
  const house = await env.DB.prepare(`SELECT 1 AS ok FROM houses WHERE id = ?1 AND status = 'visible'`).bind(houseId).first();
  if (!house) throw new HttpError(404, 'not_found', 'Esta casa não existe ou foi removida.');

  const id = newId();
  const now = nowSeconds();
  const bodyHash = await sha256Hex(text.toLowerCase().replace(/\s+/g, ' '));
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO comments (id, house_id, author, body, body_hash, creator_hash, created_at, status, pending, approved, avatar, admin)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'visible', 0, 1, 0, 1)`,
    ).bind(id, houseId, ADMIN_AUTHOR, text, bodyHash, ADMIN_CREATOR, now),
    refreshHouseStats(env, houseId),
    logAdmin(env, 'comment', 'comment', id, text.slice(0, 80)),
  ]);
  return json({ comment: { id, author: ADMIN_AUTHOR, body: text, createdAt: now, avatar: 0, admin: true } }, 201);
}

export async function rateHouse(req: Request, env: Env, rawId: string): Promise<Response> {
  const houseId = parseId(rawId);
  const body = await readJson(req);
  const stars = body.stars;
  if (typeof stars !== 'number' || !Number.isInteger(stars) || stars < 1 || stars > 5) {
    throw invalid('stars', 'Escolhe entre 1 e 5 estrelas.');
  }
  if (typeof body.deviceId !== 'string' || !DEVICE_ID.test(body.deviceId)) {
    throw invalid('deviceId', 'Pedido inválido.');
  }
  await requireActiveHouse(env, houseId);
  await assertRatingsOpen(env);

  await verifyTurnstile(env, body.turnstileToken, req, 'rate');
  const network = clientNetwork(req);
  const ipHash = await privateHash(env, 'ip', network);
  await assertNotBlocked(env, ipHash);
  const own = await env.DB.prepare(`SELECT 1 AS own FROM houses WHERE id = ?1 AND creator_hash = ?2`).bind(houseId, ipHash).first();
  if (own) throw new HttpError(403, 'own_house', 'Não podes avaliar uma casa registada a partir da tua rede.');
  await rateLimit(env, 'rating', ipHash, LIMITS.rating);

  // One rating per device per house (rating again replaces it), and at most a few
  // devices per network per house, so new device ids alone cannot stuff the score.
  const voterHash = await privateHash(env, 'device', body.deviceId);
  const networkHash = await privateHash(env, 'rate-network', wideNetworkOf(clientIp(req)));
  const existing = await env.DB.prepare(
    `SELECT
       (SELECT stars FROM ratings WHERE house_id = ?1 AND voter_hash = ?2) AS mine,
       (SELECT COUNT(*) FROM ratings WHERE house_id = ?1 AND network_hash = ?3) AS from_network,
       (SELECT COUNT(DISTINCT network_hash) FROM ratings WHERE house_id = ?1 AND created_at > ?4) AS last_hour`,
  )
    .bind(houseId, voterHash, networkHash, nowSeconds() - 3600)
    .first<{ mine: number | null; from_network: number; last_hour: number }>();
  if (!existing?.mine && (existing?.from_network ?? 0) >= MAX_RATINGS_PER_NETWORK) {
    throw new HttpError(409, 'network_limit', 'Já foram dadas várias avaliações a esta casa a partir da tua rede.');
  }

  // A sudden wave of ratings on one house is kept aside until a moderator accepts it.
  const held = (existing?.last_hour ?? 0) >= RATING_BURST_PER_HOUR;
  const now = nowSeconds();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO ratings (house_id, voter_hash, network_hash, stars, created_at, updated_at, held)
       VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6)
       ON CONFLICT (house_id, voter_hash) DO UPDATE SET stars = excluded.stars, updated_at = excluded.updated_at,
         held = MAX(ratings.held, excluded.held)`,
    ).bind(houseId, voterHash, networkHash, stars, now, held ? 1 : 0),
    refreshHouseStats(env, houseId),
    logActivity(env, {
      action: existing?.mine ? 'rating_change' : 'rating_new',
      houseId,
      detail: existing?.mine ? { stars, previous: existing.mine, held } : { stars, held },
      network: ipHash,
      pending: held,
    }),
  ]);
  const row = await env.DB.prepare(`SELECT rating_sum, rating_count FROM houses WHERE id = ?1`)
    .bind(houseId)
    .first<{ rating_sum: number; rating_count: number }>();
  const count = row?.rating_count ?? 0;
  return json({
    rating: count > 0 ? Math.round(((row?.rating_sum ?? 0) / count) * 10) / 10 : null,
    ratingCount: count,
    stars,
    held,
  });
}

/** Removes this device's rating of a house (the same key that allows one rating per device), and recomputes the average. */
export async function removeRating(req: Request, env: Env, rawId: string): Promise<Response> {
  const houseId = parseId(rawId);
  const body = await readJson(req);
  if (typeof body.deviceId !== 'string' || !DEVICE_ID.test(body.deviceId)) {
    throw invalid('deviceId', 'Pedido inválido.');
  }
  await requireActiveHouse(env, houseId);
  await assertRatingsOpen(env);
  const voterHash = await privateHash(env, 'device', body.deviceId);
  const previous = await env.DB.prepare(`SELECT stars FROM ratings WHERE house_id = ?1 AND voter_hash = ?2`)
    .bind(houseId, voterHash)
    .first<{ stars: number }>();
  let removed = false;
  // There is no Turnstile here, so a request with nothing to remove must not write to D1.
  if (previous) {
    const ipHash = await privateHash(env, 'ip', clientNetwork(req));
    await rateLimit(env, 'rating', ipHash, LIMITS.rating);
    const [deleted] = await env.DB.batch([
      env.DB.prepare(`DELETE FROM ratings WHERE house_id = ?1 AND voter_hash = ?2`).bind(houseId, voterHash),
      refreshHouseStats(env, houseId),
      logActivity(env, { action: 'rating_remove', houseId, detail: { stars: previous.stars }, network: ipHash }),
    ]);
    removed = (deleted?.meta.changes ?? 0) > 0;
  }
  const row = await env.DB.prepare(`SELECT rating_sum, rating_count FROM houses WHERE id = ?1`)
    .bind(houseId)
    .first<{ rating_sum: number; rating_count: number }>();
  const count = row?.rating_count ?? 0;
  return json({
    removed,
    rating: count > 0 ? Math.round(((row?.rating_sum ?? 0) / count) * 10) / 10 : null,
    ratingCount: count,
  });
}

export async function report(req: Request, env: Env): Promise<Response> {
  const body = await readJson(req);
  const targetType = parseTargetType(body.type);
  if (typeof body.id !== 'string' || !ID_PATTERN.test(body.id)) throw invalid('id', 'Pedido inválido.');
  const targetId = body.id;
  if (typeof body.reason !== 'string' || !REPORT_REASONS.has(body.reason)) {
    throw invalid('reason', 'Escolhe o motivo da denúncia.');
  }
  const details = cleanText(body.details, { field: 'details', label: 'Detalhes', min: 0, max: REPORT_DETAILS_MAX, multiline: true });
  assertNoLinks(details, 'details');
  const table = TARGET_TABLE[targetType];
  const houseIdSql = targetType === 'house' ? 'id' : 'house_id';
  const target = await env.DB.prepare(`SELECT ${houseIdSql} AS house_id FROM ${table} WHERE id = ?1 AND status = 'visible'`)
    .bind(targetId)
    .first<{ house_id: string }>();
  if (!target) throw new HttpError(404, 'not_found', 'Não encontrado.');

  await verifyTurnstile(env, body.turnstileToken, req, 'report');
  const network = clientNetwork(req);
  const ipHash = await privateHash(env, 'ip', network);
  // A blocked network cannot use reports to hide other people's content either.
  await assertNotBlocked(env, ipHash);
  await rateLimit(env, 'report', ipHash, LIMITS.report);
  const { reportThreshold } = await getSettings(env);

  // One report per network per item: auto-hiding needs reports from different networks,
  // and never applies to items a moderator has already approved.
  const reporterHash = await privateHash(env, 'report', wideNetworkOf(clientIp(req)));
  const already = await env.DB.prepare(`SELECT 1 AS dup FROM reports WHERE target_type = ?1 AND target_id = ?2 AND reporter_hash = ?3`)
    .bind(targetType, targetId, reporterHash)
    .first();
  const [inserted] = await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO reports (target_type, target_id, reporter_hash, reason, details, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
    ).bind(targetType, targetId, reporterHash, body.reason, details, nowSeconds()),
    env.DB.prepare(
      `UPDATE ${table} SET report_count = (SELECT COUNT(*) FROM reports WHERE target_type = ?1 AND target_id = ?2)
        WHERE id = ?2`,
    ).bind(targetType, targetId),
    // Only reports from networks without a record of rejected reports can hide an item on their own.
    env.DB.prepare(
      `UPDATE ${table} SET status = 'hidden'
        WHERE id = ?1 AND status = 'visible' AND approved = 0
          AND (SELECT COUNT(*) FROM reports r LEFT JOIN reporter_strikes s ON s.reporter_hash = r.reporter_hash
                WHERE r.target_type = ?3 AND r.target_id = ?1 AND r.reviewed = 0
                  AND (s.strikes IS NULL OR s.strikes < ?4 OR s.updated_at < ?5)) >= ?2`,
    ).bind(
      targetId,
      reportThreshold + (targetType === 'house' ? EXTRA_REPORTS_FOR_HOUSE : 0),
      targetType,
      MAX_REPORTER_STRIKES,
      nowSeconds() - STRIKE_EXPIRY_SECONDS,
    ),
    refreshHouseStats(env, target.house_id),
    ...(already
      ? []
      : [
          logActivity(env, {
            action: 'report',
            houseId: target.house_id,
            targetId,
            detail: { type: targetType, reason: body.reason, text: details },
            network: ipHash,
          }),
        ]),
  ]);
  if (body.reason === 'other' && !already) waitUntil(emailOwnerRequest(env, targetType, targetId, target.house_id, details));
  return json({ ok: true, counted: (inserted?.meta.changes ?? 0) > 0 });
}
