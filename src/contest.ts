// The yearly contest: ratings close on Christmas Eve (or Halloween night) at 23:59, Lisbon time,
// and the best rated house of the season is announced at once. The winner is worked out by the
// first request after the close (or the daily cron) and stored, so later moderation never changes it.
import type { Env } from './env';
import { HttpError } from './http';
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

const winnerKey = (season: Season, year: number) => `contest_winner_${season}_${year}`;

interface WinnerRow {
  id: string;
  title: string;
  address: string | null;
  cover_photo_id: string | null;
  rating_sum: number;
  rating_count: number;
}

/** Reads the stored winner, or works it out and stores it the first time. */
async function decideWinner(env: Env, season: Season, year: number): Promise<ContestWinner | null> {
  const key = winnerKey(season, year);
  const stored = await env.DB.prepare(`SELECT value FROM settings WHERE key = ?1`).bind(key).first<{ value: string }>();
  if (stored) return parseWinner(stored.value);

  // Ratings waiting for review do not count: they are already left out of rating_sum and rating_count.
  const row = await env.DB.prepare(
    `SELECT id, title, address, cover_photo_id, rating_sum, rating_count FROM houses
      WHERE status = 'visible' AND season = ?1 AND season_year = ?2 AND rating_count > 0
      ORDER BY (rating_sum + ?3) / (rating_count + ?4) DESC, rating_count DESC, created_at ASC, id ASC
      LIMIT 1`,
  )
    .bind(season, year, PRIOR_RATING * PRIOR_WEIGHT, PRIOR_WEIGHT)
    .first<WinnerRow>();
  const winner: ContestWinner | null = row
    ? {
        id: row.id,
        title: row.title,
        address: row.address,
        cover: row.cover_photo_id,
        rating: Math.round((row.rating_sum / row.rating_count) * 10) / 10,
        ratingCount: row.rating_count,
      }
    : null;
  // Two first requests at once may both get here; the first write wins and both read it back.
  await env.DB.prepare(`INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)`)
    .bind(key, JSON.stringify(winner), nowSeconds())
    .run();
  const saved = await env.DB.prepare(`SELECT value FROM settings WHERE key = ?1`).bind(key).first<{ value: string }>();
  return saved ? parseWinner(saved.value) : winner;
}

function parseWinner(value: string): ContestWinner | null {
  try {
    const parsed = JSON.parse(value) as ContestWinner | null;
    return parsed && typeof parsed.id === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

/** For the daily cron: stores the winner even if nobody visits right after the close. */
export async function settleContest(env: Env): Promise<void> {
  await currentContest(env);
}
