// The site's calendar: Halloween from 1 October to 7 November, Christmas the rest of the year.
import type { Season } from './settings';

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

/** A wall-clock time in Lisbon, in seconds since the epoch. */
export function lisbonTime(year: number, month: number, day: number, hour = 0, minute = 0): number {
  const local = Date.UTC(year, month - 1, day, hour, minute);
  return Math.floor((local - lisbonOffsetMinutes(local) * 60000) / 1000);
}

const halloweenStart = (year: number) => lisbonTime(year, 10, 1);
const halloweenEnd = (year: number) => lisbonTime(year, 11, 8);

export function calendarSeason(now: number): Season {
  const year = new Date(now * 1000).getUTCFullYear();
  return now >= halloweenStart(year) && now < halloweenEnd(year) ? 'halloween' : 'christmas';
}

/** The next moment the calendar changes the season, in seconds. */
export function nextSeasonSwitch(now: number): number {
  const year = new Date(now * 1000).getUTCFullYear();
  return [halloweenStart(year), halloweenEnd(year), halloweenStart(year + 1)].find((t) => t > now)!;
}
