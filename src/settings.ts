import type { Env } from './env';
import { calendarSeason } from './calendar';
import { HttpError } from './http';
import { nowSeconds } from './util';

export const SEASONS = ['christmas', 'halloween'] as const;
export type Season = (typeof SEASONS)[number];

export type Moderation = 'open' | 'review';

export interface Settings {
  season: Season;
  /** Until this time (seconds) the admin's choice of season replaces the calendar's; 0 when the calendar decides. */
  seasonUntil: number;
  reportThreshold: number;
  contactEmail: string;
  /** 'open' publishes at once; 'review' holds new houses, photos and comments for a moderator. */
  moderation: Moderation;
  /** New houses, photos and comments in one hour that switch on surge protection. 0 turns it off. */
  surgeLimit: number;
  /** Until this time (seconds) new content is held, because of a publishing surge. */
  surgeUntil: number;
  /** When a moderator last ended a surge: content before it does not count again. */
  surgeResetAt: number;
}

export const DEFAULT_REPORT_THRESHOLD = 3;
export const DEFAULT_SURGE_LIMIT = 40;

export function isSeason(value: unknown): value is Season {
  return typeof value === 'string' && (SEASONS as readonly string[]).includes(value);
}

export async function getSettings(env: Env): Promise<Settings> {
  const { results } = await env.DB.prepare(`SELECT key, value FROM settings`).all<{ key: string; value: string }>();
  const map = new Map(results.map((r) => [r.key, r.value]));
  const now = nowSeconds();
  const chosen = map.get('season');
  const until = intSetting(map.get('season_until'), 0, Number.MAX_SAFE_INTEGER, 0);
  const manual = until > now && isSeason(chosen);
  const threshold = Number(map.get('report_threshold'));
  return {
    season: manual ? chosen : calendarSeason(now),
    seasonUntil: manual ? until : 0,
    reportThreshold: Number.isInteger(threshold) && threshold >= 1 && threshold <= 50 ? threshold : DEFAULT_REPORT_THRESHOLD,
    contactEmail: map.get('contact_email') ?? env.CONTACT_EMAIL ?? '',
    moderation: map.get('moderation') === 'review' ? 'review' : 'open',
    surgeLimit: intSetting(map.get('surge_limit'), 0, 10_000, DEFAULT_SURGE_LIMIT),
    surgeUntil: intSetting(map.get('surge_until'), 0, Number.MAX_SAFE_INTEGER, 0),
    surgeResetAt: intSetting(map.get('surge_reset_at'), 0, Number.MAX_SAFE_INTEGER, 0),
  };
}

function intSetting(raw: string | undefined, min: number, max: number, fallback: number): number {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

export function setSetting(env: Env, key: string, value: string): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).bind(key, value, nowSeconds());
}

/** Networks a moderator blocked cannot publish anything. */
export async function assertNotBlocked(env: Env, networkHash: string): Promise<void> {
  const blocked = await env.DB.prepare(`SELECT 1 AS b FROM blocked_networks WHERE network_hash = ?1`)
    .bind(networkHash)
    .first();
  if (blocked) {
    throw new HttpError(403, 'blocked', 'Não é possível publicar a partir desta rede.');
  }
}

export function logAdmin(env: Env, action: string, targetType = '', targetId = '', detail = ''): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO admin_log (action, target_type, target_id, detail, created_at) VALUES (?1, ?2, ?3, ?4, ?5)`,
  ).bind(action, targetType, targetId, detail.slice(0, 500), nowSeconds());
}
