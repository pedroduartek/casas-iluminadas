import type { Env } from './env';
import { logActivity } from './activity';
import { HttpError, json } from './http';
import { clientNetwork, nowSeconds, privateHash } from './util';
import { parseId } from './validation';

/**
 * Visits counted per day across the site; past it they are not counted. Each one costs about 9 row writes
 * (indexes included) plus its later cleanup, and D1 stops the whole site at 100,000 a day on the free tier.
 */
export const DAILY_VIEW_LIMIT = 5_000;

const today = () => Math.floor(nowSeconds() / 86400);

/** Counts a visit to a house: once per network and day. Called by the page's script, so link-preview bots do not count. */
export async function countView(req: Request, env: Env, rawId: string): Promise<Response> {
  const houseId = parseId(rawId);
  const day = today();
  const counter = `views:${day}`;
  const used = await env.DB.prepare(`SELECT value FROM usage_counters WHERE name = ?1`).bind(counter).first<{ value: number }>();
  const current = () =>
    env.DB.prepare(`SELECT view_count FROM houses WHERE id = ?1 AND status = 'visible'`).bind(houseId).first<{ view_count: number }>();
  if ((used?.value ?? 0) >= DAILY_VIEW_LIMIT) {
    const house = await current();
    if (!house) throw new HttpError(404, 'not_found', 'Esta casa não existe ou foi removida.');
    return json({ views: house.view_count, counted: false });
  }

  const viewer = await privateHash(env, 'view', clientNetwork(req));
  const inserted = await env.DB.prepare(
    `INSERT INTO house_views (house_id, viewer_hash, day)
     SELECT id, ?2, ?3 FROM houses WHERE id = ?1 AND status = 'visible'
     ON CONFLICT DO NOTHING RETURNING house_id`,
  )
    .bind(houseId, viewer, day)
    .first();
  if (inserted) {
    // The activity log uses the same network hash as creator_hash, so a visitor can be followed across actions.
    const network = await privateHash(env, 'ip', clientNetwork(req));
    await env.DB.batch([
      logActivity(env, { action: 'view', houseId, network }),
      env.DB.prepare(`UPDATE houses SET view_count = view_count + 1 WHERE id = ?1`).bind(houseId),
      env.DB.prepare(
        `INSERT INTO usage_counters (name, value) VALUES (?1, 1) ON CONFLICT (name) DO UPDATE SET value = value + 1`,
      ).bind(counter),
    ]);
  }
  const house = await current();
  if (!house) throw new HttpError(404, 'not_found', 'Esta casa não existe ou foi removida.');
  return json({ views: house.view_count, counted: !!inserted });
}

/** Keeps yesterday (a day boundary must not count a visit twice) and drops the rest. */
export function cleanViews(env: Env): D1PreparedStatement[] {
  const keep = today() - 1;
  return [
    env.DB.prepare(`DELETE FROM house_views WHERE day < ?1`).bind(keep),
    env.DB.prepare(`DELETE FROM usage_counters WHERE name LIKE 'views:%' AND CAST(substr(name, 7) AS INTEGER) < ?1`).bind(keep),
  ];
}
