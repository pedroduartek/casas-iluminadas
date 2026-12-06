import type { Env } from './env';
import { HttpError } from './http';
import { nowSeconds } from './util';

// Hard ceilings below Cloudflare's free R2 tier (10 GB stored, 1M writes a month), so the site
// can never cause a charge. Raising them is a code change, on purpose.
export const PHOTO_STORAGE_LIMIT_BYTES = 9_000_000_000;
// Each photo is two R2 writes (full + thumbnail): 2,000 a day is at most ~124k writes a month.
export const DAILY_PHOTO_LIMIT = 2000;

export interface PhotoBudget {
  bytes: number;
  bytesLimit: number;
  photos24h: number;
  photosDailyLimit: number;
}

export async function photoBudget(env: Env): Promise<PhotoBudget> {
  const row = await env.DB.prepare(
    `SELECT (SELECT COALESCE(SUM(value), 0) FROM usage_counters WHERE name = 'photo_bytes') AS bytes,
            (SELECT COUNT(*) FROM photos WHERE created_at > ?1) AS photos24h`,
  )
    .bind(nowSeconds() - 86400)
    .first<{ bytes: number; photos24h: number }>();
  return {
    bytes: Number(row?.bytes ?? 0),
    bytesLimit: PHOTO_STORAGE_LIMIT_BYTES,
    photos24h: Number(row?.photos24h ?? 0),
    photosDailyLimit: DAILY_PHOTO_LIMIT,
  };
}

/** Refuses new photos once storing them could leave the free tier. */
export async function assertPhotoBudget(env: Env, count: number, bytes: number): Promise<void> {
  const budget = await photoBudget(env);
  if (budget.photos24h + count > budget.photosDailyLimit || budget.bytes + bytes > budget.bytesLimit) {
    throw new HttpError(
      503,
      'photo_limit',
      'De momento não é possível adicionar mais fotos ao site. Tenta mais tarde.',
      {},
      { 'Retry-After': '3600' },
    );
  }
}

export function addPhotoBytes(env: Env, bytes: number): D1PreparedStatement {
  return env.DB.prepare(`UPDATE usage_counters SET value = value + ?1 WHERE name = 'photo_bytes'`).bind(bytes);
}

/** Must run before the photos are marked 'deleted' in the same batch. */
export function releasePhotoBytes(env: Env, where: string, id: string): D1PreparedStatement {
  return env.DB.prepare(
    `UPDATE usage_counters SET value = MAX(0, value - (
       SELECT COALESCE(SUM(bytes + thumb_bytes), 0) FROM photos WHERE ${where} AND status != 'deleted'))
     WHERE name = 'photo_bytes'`,
  ).bind(id);
}
