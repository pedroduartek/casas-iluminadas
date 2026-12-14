// The yearly contest: ratings close on Christmas Eve (or Halloween night) at 23:59, Lisbon time,
// and the best rated house of the season is announced at once. The winner is worked out by the
// first request after the close (or the daily cron) and stored, so later moderation never changes it.
import type { Env } from './env';
import { HttpError, json } from './http';
import { getSettings, type Season } from './settings';
import { nowSeconds } from './util';

/** Same Bayesian average as the home page and the list: a few 5-star votes do not beat a well-loved house. */
export const PRIOR_RATING = 3.5;
export const PRIOR_WEIGHT = 5;

const CLOSING_DAY: Record<Season, { month: number; day: number }> = {
  christmas: { month: 12, day: 24 },
  halloween: { month: 10, day: 31 },
};

/** The countdown shows this long before the close. */
const COUNTDOWN_DAYS = 60;
/** The winner stays announced this long after the close (or until the season is switched). */
const WINNER_DAYS = 120;

export interface ContestWinner {
  id: string;
  title: string;
  address: string | null;
  cover: string | null;
  rating: number;
  ratingCount: number;
}

export interface Contest {
  season: Season;
  year: number;
  /** Seconds since the epoch. */
  closesAt: number;
  closed: boolean;
  /** Only once closed; null when no house had a rating. */
  winner: ContestWinner | null;
}

/** Minutes Lisbon is ahead of UTC at a given instant. */
function lisbonOffsetMinutes(ms: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Lisbon',
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return Math.round((asUtc - Math.floor(ms / 60000) * 60000) / 60000);
}

/** 23:59 Lisbon time on the season's closing day of a year, in seconds. */
export function closingTime(season: Season, year: number): number {
  const { month, day } = CLOSING_DAY[season];
  const local = Date.UTC(year, month - 1, day, 23, 59);
  const ms = local - lisbonOffsetMinutes(local) * 60000;
  return Math.floor(ms / 1000);
}

/** The closing time nearest to now: this year's, or last year's in the first weeks of a new year. */
function nearestClose(season: Season, now: number): { year: number; closesAt: number } {
  const year = new Date(now * 1000).getUTCFullYear();
  const options = [year - 1, year, year + 1].map((y) => ({ year: y, closesAt: closingTime(season, y) }));
  return options.reduce((best, o) => (Math.abs(o.closesAt - now) < Math.abs(best.closesAt - now) ? o : best));
}

/** The year of the season that a moment belongs to: the year of its nearest closing day. */
export function seasonYear(season: Season, now = nowSeconds()): number {
  return nearestClose(season, now).year;
}

/** The houses on the site: the active season of the current year. */
export async function currentEdition(env: Env, now = nowSeconds()): Promise<{ season: Season; year: number }> {
  const { season } = await getSettings(env);
  return { season, year: seasonYear(season, now) };
}

/** The contest to show now for the active season, or null outside the countdown and winner windows. */
export async function currentContest(env: Env, season?: Season, now = nowSeconds()): Promise<Contest | null> {
  const active = season ?? (await getSettings(env)).season;
  const { year, closesAt } = nearestClose(active, now);
  const closed = now >= closesAt;
  if (!closed && closesAt - now > COUNTDOWN_DAYS * 86400) return null;
  if (closed && now - closesAt > WINNER_DAYS * 86400) return null;
  return { season: active, year, closesAt, closed, winner: closed ? await decideWinner(env, active, year) : null };
}

/** Ratings and their removal are frozen from the close until the winner window ends. */
export async function assertRatingsOpen(env: Env, now = nowSeconds()): Promise<void> {
  const { season } = await getSettings(env);
  const { closesAt } = nearestClose(season, now);
  if (now >= closesAt && now - closesAt <= WINNER_DAYS * 86400) {
    throw new HttpError(409, 'contest_closed', 'As avaliações fecharam. Já conhecemos a vencedora deste ano.');
  }
}

/** The contest order: the same Bayesian score as the ranking, then more ratings, then the earlier house. */
const RANK_ORDER = `(rating_sum + ?3) / (rating_count + ?4) DESC, rating_count DESC, created_at ASC, id ASC`;

const rankedKey = (season: Season, year: number) => `contest_ranked_${season}_${year}`;

/** Freezes the ranking the first time it is asked for after the close. Safe to call any number of times. */
async function freezeRanking(env: Env, season: Season, year: number): Promise<void> {
  const key = rankedKey(season, year);
  if (await env.DB.prepare(`SELECT 1 AS done FROM settings WHERE key = ?1`).bind(key).first()) return;
  // One transaction: a second request racing this one finds the marker and inserts nothing.
  // Ratings waiting for review do not count: they are already left out of rating_sum and rating_count.
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO contest_results (season, year, rank, house_id, rating_sum, rating_count)
       SELECT ?1, ?2,
              ROW_NUMBER() OVER (ORDER BY ${RANK_ORDER}),
              id, rating_sum, rating_count
         FROM houses
        WHERE status = 'visible' AND season = ?1 AND season_year = ?2 AND rating_count > 0
          AND NOT EXISTS (SELECT 1 FROM settings WHERE key = ?5)`,
    ).bind(season, year, PRIOR_RATING * PRIOR_WEIGHT, PRIOR_WEIGHT, key),
    env.DB.prepare(`INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?1, '1', ?2)`).bind(key, nowSeconds()),
  ]);
}

export interface RankedHouse extends ContestWinner {
  place: number;
}

interface RankedRow {
  place: number;
  id: string;
  title: string;
  address: string | null;
  cover_photo_id: string | null;
  rating_sum: number;
  rating_count: number;
}

/** The frozen ranking, counted over the houses still visible (a removed house leaves no gap). */
export async function contestRanking(env: Env, season: Season, year: number, limit = 5000): Promise<RankedHouse[]> {
  await freezeRanking(env, season, year);
  const { results } = await env.DB.prepare(
    `SELECT ROW_NUMBER() OVER (ORDER BY r.rank) AS place, h.id, h.title, h.address, h.cover_photo_id, r.rating_sum, r.rating_count
       FROM contest_results r JOIN houses h ON h.id = r.house_id
      WHERE r.season = ?1 AND r.year = ?2 AND h.status = 'visible'
      ORDER BY r.rank
      LIMIT ?3`,
  )
    .bind(season, year, limit)
    .all<RankedRow>();
  return results.map((r) => ({
    place: r.place,
    id: r.id,
    title: r.title,
    address: r.address,
    cover: r.cover_photo_id,
    rating: Math.round((r.rating_sum / r.rating_count) * 10) / 10,
    ratingCount: r.rating_count,
  }));
}

async function decideWinner(env: Env, season: Season, year: number): Promise<ContestWinner | null> {
  const [first] = await contestRanking(env, season, year, 1);
  if (!first) return null;
  const { place: _place, ...winner } = first;
  return winner;
}

export interface HouseResult {
  season: Season;
  year: number;
  place: number;
  total: number;
}

/** Where a house finished in its contest, if it was ranked. Kept for good: old links still show it. */
export async function houseResult(env: Env, houseId: string): Promise<HouseResult | null> {
  return env.DB.prepare(
    `WITH mine AS (SELECT season, year FROM contest_results WHERE house_id = ?1 ORDER BY year DESC LIMIT 1),
          ranked AS (
            SELECT r.house_id, r.season, r.year,
                   ROW_NUMBER() OVER (ORDER BY r.rank) AS place, COUNT(*) OVER () AS total
              FROM contest_results r JOIN mine ON r.season = mine.season AND r.year = mine.year
              JOIN houses h ON h.id = r.house_id
             WHERE h.status = 'visible')
     SELECT season, year, place, total FROM ranked WHERE house_id = ?1`,
  )
    .bind(houseId)
    .first<HouseResult>();
}

/** GET /api/ranking: the frozen ranking of the current contest, once it has closed. */
export async function rankingResponse(env: Env): Promise<Response> {
  const contest = await currentContest(env);
  if (!contest) return json({ contest: null, houses: [] }, 200, { 'Cache-Control': 'public, max-age=60' });
  const houses = contest.closed ? await contestRanking(env, contest.season, contest.year) : [];
  const { winner: _winner, ...summary } = contest;
  return json({ contest: summary, houses }, 200, { 'Cache-Control': 'public, max-age=60' });
}

/**
 * GET /api/admin/contest-preview: the contest as it would close right now, for the admin to see the
 * closed site before the day. Worked out from the current ratings; nothing is stored.
 */
export async function contestPreview(env: Env): Promise<Response> {
  const { season, year } = await currentEdition(env);
  const { results } = await env.DB.prepare(
    `SELECT ROW_NUMBER() OVER (ORDER BY ${RANK_ORDER}) AS place, id, title, address, cover_photo_id, rating_sum, rating_count
       FROM houses
      WHERE status = 'visible' AND season = ?1 AND season_year = ?2 AND rating_count > 0
      ORDER BY place`,
  )
    .bind(season, year, PRIOR_RATING * PRIOR_WEIGHT, PRIOR_WEIGHT)
    .all<RankedRow>();
  const houses: RankedHouse[] = results.map((r) => ({
    place: r.place,
    id: r.id,
    title: r.title,
    address: r.address,
    cover: r.cover_photo_id,
    rating: Math.round((r.rating_sum / r.rating_count) * 10) / 10,
    ratingCount: r.rating_count,
  }));
  const winner = houses[0] ? (({ place: _place, ...w }) => w)(houses[0]) : null;
  return json({ contest: { season, year, closesAt: closingTime(season, year), closed: true, winner }, houses });
}

/** For the daily cron: freezes the ranking even if nobody visits right after the close. */
export async function settleContest(env: Env): Promise<void> {
  await currentContest(env);
}
