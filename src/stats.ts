import type { Env } from './env';
import { nowSeconds } from './util';

/**
 * The ranking score, from a house's ratings: the lower bound of a Bayesian credible interval for its
 * average (Evan Miller, "Ranking Items With Star Ratings"). A Dirichlet prior adds one ghost rating on
 * each of the 5 stars; the score is the mean minus 1.65 standard errors (95% one-sided). Few ratings
 * mean a wide interval and a low score, and agreeing ratings score higher than scattered ones with the
 * same average. Used for the contest, the front page and the list (migration 0016 holds the same SQL).
 */
const SCORE_SQL = `(
  SELECT (s + 15.0) / (n + 5)
         - 1.65 * sqrt(max((q + 55.0) / (n + 5) - ((s + 15.0) / (n + 5)) * ((s + 15.0) / (n + 5)), 0) / (n + 6))
    FROM (SELECT COALESCE(SUM(stars), 0) AS s, COALESCE(SUM(stars * stars), 0) AS q, COUNT(*) AS n
            FROM ratings WHERE house_id = houses.id AND held = 0))`;

/**
 * Recomputes the counters of some houses from the source rows. Run in the same batch
 * (transaction) as the change, so the counters never drift.
 */
export function refreshHouses(env: Env, houseIds: string[]): D1PreparedStatement {
  return env.DB.prepare(
    `UPDATE houses SET
       rating_sum    = (SELECT COALESCE(SUM(stars), 0) FROM ratings WHERE house_id = houses.id AND held = 0),
       rating_count  = (SELECT COUNT(*) FROM ratings WHERE house_id = houses.id AND held = 0),
       rating_score  = ${SCORE_SQL},
       comment_count = (SELECT COUNT(*) FROM comments WHERE house_id = houses.id AND status = 'visible'),
       photo_count   = (SELECT COUNT(*) FROM photos WHERE house_id = houses.id AND status = 'visible'),
       cover_photo_id = (SELECT id FROM photos WHERE house_id = houses.id AND status = 'visible'
                         ORDER BY created_at ASC, COALESCE(sort_id, id) ASC LIMIT 1),
       updated_at    = ?2
     WHERE id IN (SELECT value FROM json_each(?1))`,
  ).bind(JSON.stringify(houseIds), nowSeconds());
}

export function refreshHouseStats(env: Env, houseId: string): D1PreparedStatement {
  return refreshHouses(env, [houseId]);
}

export function photoKey(houseId: string, photoId: string, thumb: boolean): string {
  return `h/${houseId}/${photoId}${thumb ? '-t' : ''}.jpg`;
}
