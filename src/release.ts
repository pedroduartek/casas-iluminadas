import type { Env } from './env';
import { logAdmin } from './settings';
import { refreshHouses } from './stats';
import { nowSeconds } from './util';

/** Content held by a surge, and ratings held by a burst, wait this long for a moderator and then go through. */
export const AUTO_RELEASE_SECONDS = 86400;

/** Publishes what was held only for its volume and nobody decided on. Blocked networks stay out. */
export async function releaseHeld(env: Env): Promise<number> {
  const now = nowSeconds();
  const due = `status = 'hidden' AND pending = 1 AND release_at <= ?1
               AND creator_hash NOT IN (SELECT network_hash FROM blocked_networks)`;
  const dueRatings = `held = 1 AND updated_at <= ?1`;
  const { results } = await env.DB.prepare(
    `SELECT id FROM houses WHERE ${due}
     UNION SELECT house_id FROM photos WHERE ${due}
     UNION SELECT house_id FROM comments WHERE ${due}
     UNION SELECT house_id FROM ratings WHERE held = 1 AND updated_at <= ?2`,
  )
    .bind(now, now - AUTO_RELEASE_SECONDS)
    .all<{ id: string }>();
  if (results.length === 0) return 0;
  await env.DB.batch([
    ...['houses', 'photos', 'comments'].map((table) =>
      env.DB.prepare(`UPDATE ${table} SET status = 'visible', pending = 0, release_at = NULL WHERE ${due}`).bind(now),
    ),
    env.DB.prepare(`UPDATE ratings SET held = 0 WHERE ${dueRatings}`).bind(now - AUTO_RELEASE_SECONDS),
    refreshHouses(env, results.map((r) => r.id)),
    logAdmin(env, 'auto_release', '', '', `${results.length} ${results.length === 1 ? 'casa' : 'casas'}`),
  ]);
  return results.length;
}
