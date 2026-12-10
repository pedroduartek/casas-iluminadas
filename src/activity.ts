import type { Env } from './env';
import { json } from './http';
import { nowSeconds } from './util';

/** How long visitor actions stay in the admin's Activity tab. */
export const ACTIVITY_RETENTION_SECONDS = 90 * 86400;
const PAGE_SIZE = 50;

export type ActivityAction =
  | 'house_new'
  | 'photos_new'
  | 'comment_new'
  | 'rating_new'
  | 'rating_change'
  | 'rating_remove'
  | 'report'
  | 'view';

/** Filters in the Activity tab; each covers one or more actions. */
const FILTERS: Record<string, ActivityAction[]> = {
  houses: ['house_new'],
  photos: ['photos_new'],
  comments: ['comment_new'],
  ratings: ['rating_new', 'rating_change', 'rating_remove'],
  reports: ['report'],
  views: ['view'],
};

export interface ActivityEntry {
  action: ActivityAction;
  houseId: string;
  targetId?: string;
  detail?: Record<string, unknown>;
  /** The salted network hash (same as creator_hash). */
  network?: string;
  pending?: boolean;
}

/** One row in the visitor activity log; goes in the same batch as the action it records. */
export function logActivity(env: Env, entry: ActivityEntry): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO activity_log (action, house_id, target_id, detail, network_hash, pending, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
  ).bind(
    entry.action,
    entry.houseId,
    entry.targetId ?? '',
    JSON.stringify(entry.detail ?? {}),
    entry.network ?? '',
    entry.pending ? 1 : 0,
    nowSeconds(),
  );
}

export function cleanActivity(env: Env): D1PreparedStatement {
  return env.DB.prepare(`DELETE FROM activity_log WHERE created_at < ?1`).bind(nowSeconds() - ACTIVITY_RETENTION_SECONDS);
}

/** Newest first, 50 at a time; `before` is the last id already shown. */
export async function adminActivity(req: Request, env: Env): Promise<Response> {
  const params = new URL(req.url).searchParams;
  const before = Number.parseInt(params.get('before') ?? '', 10);
  const actions = FILTERS[params.get('type') ?? ''] ?? null;
  const network = /^[0-9a-f]{8}$/.test(params.get('network') ?? '') ? params.get('network')! : null;

  const where: string[] = [];
  const binds: unknown[] = [];
  if (Number.isFinite(before) && before > 0) {
    binds.push(before);
    where.push(`a.id < ?${binds.length}`);
  }
  if (actions) {
    where.push(`a.action IN (${actions.map((a) => { binds.push(a); return `?${binds.length}`; }).join(', ')})`);
  }
  if (network) {
    // Index range on the full hash, matched by its first 8 characters as shown in the board.
    binds.push(network, `${network}g`);
    where.push(`a.network_hash >= ?${binds.length - 1} AND a.network_hash < ?${binds.length}`);
  }
  binds.push(PAGE_SIZE + 1);
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.action, a.house_id, a.target_id, a.detail, a.pending, a.created_at,
            substr(a.network_hash, 1, 8) AS network,
            EXISTS (SELECT 1 FROM blocked_networks b WHERE a.network_hash != '' AND b.network_hash = a.network_hash) AS blocked,
            h.title, h.season, h.status AS house_status
       FROM activity_log a LEFT JOIN houses h ON h.id = a.house_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY a.id DESC LIMIT ?${binds.length}`,
  )
    .bind(...binds)
    .all<Record<string, unknown> & { detail: string }>();
  const entries = results.slice(0, PAGE_SIZE).map((row) => {
    let detail: unknown = {};
    try {
      detail = JSON.parse(row.detail);
    } catch {
      detail = {};
    }
    return { ...row, detail };
  });
  return json({ entries, more: results.length > PAGE_SIZE });
}
