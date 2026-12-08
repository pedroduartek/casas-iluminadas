import type { Env } from './env';
import { HttpError } from './http';
import { nowSeconds } from './util';

export interface Limit {
  limit: number;
  windowSeconds: number;
}

/** Fixed-window counters in D1, keyed by action and hashed client IP. */
export async function rateLimit(env: Env, action: string, clientHash: string, limits: Limit[], cost = 1): Promise<void> {
  const now = nowSeconds();
  const statements = limits.map(({ windowSeconds }) => {
    const windowStart = Math.floor(now / windowSeconds) * windowSeconds;
    return env.DB.prepare(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, ?3)
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN rate_limits.window_start = excluded.window_start
                      THEN rate_limits.count + excluded.count ELSE excluded.count END,
         window_start = excluded.window_start
       RETURNING count, window_start`,
    ).bind(`${action}:${windowSeconds}:${clientHash}`, windowStart, cost);
  });
  const results = await env.DB.batch<{ count: number; window_start: number }>(statements);
  limits.forEach((rule, i) => {
    const row = results[i]?.results[0];
    if (row && row.count > rule.limit) {
      const retryAfter = Math.max(1, row.window_start + rule.windowSeconds - now);
      throw new HttpError(
        429,
        'rate_limited',
        'Demasiados pedidos. Espera um pouco e tenta outra vez.',
        { retryAfter },
        { 'Retry-After': String(retryAfter) },
      );
    }
  });
}

export const LIMITS = {
  createHouse: [
    { limit: 5, windowSeconds: 3600 },
    { limit: 15, windowSeconds: 86400 },
  ],
  photos: [
    { limit: 25, windowSeconds: 3600 },
    { limit: 80, windowSeconds: 86400 },
  ],
  comment: [
    { limit: 6, windowSeconds: 600 },
    { limit: 40, windowSeconds: 86400 },
  ],
  rating: [
    { limit: 40, windowSeconds: 3600 },
    { limit: 200, windowSeconds: 86400 },
  ],
  // Address search and street names while choosing a house's place.
  geocode: [
    { limit: 30, windowSeconds: 600 },
    { limit: 150, windowSeconds: 86400 },
  ],
  // All visitors together: the public OpenStreetMap service allows about one request a second.
  geocodeAll: [{ limit: 50, windowSeconds: 60 }],
  report: [
    { limit: 15, windowSeconds: 3600 },
    { limit: 50, windowSeconds: 86400 },
  ],
} satisfies Record<string, Limit[]>;
