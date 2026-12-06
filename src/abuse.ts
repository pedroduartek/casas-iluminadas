// Controls against people gaming the site without accounts: held content, publishing surges,
// rating bursts and reporters whose reports keep being rejected.
import type { Env } from './env';
import { getSettings, logAdmin, setSetting } from './settings';
import { nowSeconds } from './util';

/** How long surge protection stays on once it trips. */
export const SURGE_HOLD_SECONDS = 6 * 3600;
/** Ratings (new or changed) on one house in one hour before more are held for review. */
export const RATING_BURST_PER_HOUR = 12;
/** Reporters with this many rejected reports no longer hide anything on their own. */
export const MAX_REPORTER_STRIKES = 2;
/** Strikes are forgotten after this long without a new one. */
export const STRIKE_EXPIRY_SECONDS = 30 * 86400;
/** Only these reasons say the content itself is bad; rejecting them earns the reporter a strike. */
export const STRIKE_REASONS = ['inappropriate', 'people', 'spam'] as const;
/** Hiding a whole house hurts more than hiding a photo or comment, so it needs more reports. */
export const EXTRA_REPORTS_FOR_HOUSE = 2;

/**
 * Whether new content must wait for a moderator: approval mode, an active surge, or a surge that this
 * request trips (too many different networks publishing in the last hour).
 */
export async function mustHoldNewContent(env: Env): Promise<boolean> {
  const settings = await getSettings(env);
  const now = nowSeconds();
  if (settings.moderation === 'review' || settings.surgeUntil > now) return true;
  if (settings.surgeLimit === 0) return false;
  const since = Math.max(now - 3600, settings.surgeResetAt);
  const row = await env.DB.prepare(
    `SELECT COUNT(DISTINCT creator_hash) AS total FROM (
       SELECT creator_hash FROM houses WHERE created_at > ?1
       UNION ALL SELECT creator_hash FROM photos WHERE created_at > ?1
       UNION ALL SELECT creator_hash FROM comments WHERE created_at > ?1)`,
  )
    .bind(since)
    .first<{ total: number }>();
  if ((row?.total ?? 0) < settings.surgeLimit) return false;
  await env.DB.batch([
    setSetting(env, 'surge_until', String(now + SURGE_HOLD_SECONDS)),
    logAdmin(env, 'surge_on', '', '', `${row?.total} redes publicaram na última hora`),
  ]);
  return true;
}

// Strong insults and slurs (pt-PT). Text with them is held for review, not refused: a refusal only teaches people to
// spell around the list. Matched on a normalized copy (no accents, common letter swaps undone).
const HOLD_WORDS =
  /\b(caralh\w*|fod[aei]\w*|fodid\w*|putas?|cona|conas|paneleir\w*|cabroe?s?|cabrao|rameir\w*|badalhoc\w*|otari[ao]s?|atrasad[oa]s? mentais?|merdos[oa]s?|macac[oa]s? de merda)\b/;

export function normalizeForFilter(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[0134578@$]/g, (c) => ({ '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', $: 's' })[c]!)
    .replace(/(\w)\1{2,}/g, '$1$1');
}

/** True when the text should wait for a moderator before it is shown. */
export function needsReview(...texts: string[]): boolean {
  return texts.some((t) => HOLD_WORDS.test(normalizeForFilter(t)));
}
