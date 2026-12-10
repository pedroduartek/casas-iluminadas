import type { Env } from './env';
import { nowSeconds } from './util';

/**
 * Recomputes a house's counters from the source rows. Run in the same batch
 * (transaction) as the change, so the counters never drift.
 */
export function refreshHouseStats(env: Env, houseId: string): D1PreparedStatement {
  return env.DB.prepare(
    `UPDATE houses SET
       rating_sum    = (SELECT COALESCE(SUM(stars), 0) FROM ratings WHERE house_id = ?1 AND held = 0),
       rating_count  = (SELECT COUNT(*) FROM ratings WHERE house_id = ?1 AND held = 0),
       comment_count = (SELECT COUNT(*) FROM comments WHERE house_id = ?1 AND status = 'visible'),
       photo_count   = (SELECT COUNT(*) FROM photos WHERE house_id = ?1 AND status = 'visible'),
       cover_photo_id = (SELECT id FROM photos WHERE house_id = ?1 AND status = 'visible'
                         ORDER BY created_at ASC, COALESCE(sort_id, id) ASC LIMIT 1),
       updated_at    = ?2
     WHERE id = ?1`,
  ).bind(houseId, nowSeconds());
}

export function photoKey(houseId: string, photoId: string, thumb: boolean): string {
  return `h/${houseId}/${photoId}${thumb ? '-t' : ''}.jpg`;
}
