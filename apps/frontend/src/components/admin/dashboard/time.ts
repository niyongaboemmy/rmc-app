import { dateLocale } from '@/lib/dateRange';

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * How long ago something happened, in the reader's language: "now",
 * "12 sec ago", "3 hr ago", "2 days ago" — and the date itself once it is more
 * than a month back, where "47 days ago" stops meaning anything.
 */
export function relativeTime(at: string | number, locale: string, now: number = Date.now()): string {
  const then = typeof at === 'number' ? at : new Date(at).getTime();
  if (Number.isNaN(then)) return '';
  const seconds = Math.round((then - now) / 1000);
  const elapsed = Math.abs(seconds);
  const format = new Intl.RelativeTimeFormat(dateLocale(locale), { numeric: 'auto', style: 'short' });

  if (elapsed < 10) return format.format(0, 'second');
  if (elapsed < MINUTE) return format.format(seconds, 'second');
  if (elapsed < HOUR) return format.format(Math.round(seconds / MINUTE), 'minute');
  if (elapsed < DAY) return format.format(Math.round(seconds / HOUR), 'hour');
  if (elapsed < 30 * DAY) return format.format(Math.round(seconds / DAY), 'day');
  return new Intl.DateTimeFormat(dateLocale(locale), { day: 'numeric', month: 'short', year: 'numeric' }).format(then);
}

/** A calendar day written out: "Tuesday 22 December". */
export function longDay(day: string, locale: string): string {
  return new Intl.DateTimeFormat(dateLocale(locale), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}
