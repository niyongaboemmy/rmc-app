/**
 * Date ranges for the admin panel: the presets, what they resolve to, how they
 * travel in a URL and how they are sent to the API.
 *
 * A "day" is a calendar day in Rwanda, the same cut the backend makes
 * (`common/utils/date-range.ts`), so "today" means the same thing on the
 * dashboard, on the list it links to and in the query behind both — whatever
 * time zone the administrator's laptop is set to.
 */

/** Rwanda keeps UTC+2 all year (no daylight saving), so a fixed offset is exact. */
const PLATFORM_OFFSET_MS = 2 * 60 * 60 * 1000;
const PLATFORM_UTC_OFFSET = '+02:00';
const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const DATE_RANGE_PRESETS = [
  'all',
  'today',
  'yesterday',
  'last7',
  'last30',
  'last90',
  'thisMonth',
  'lastMonth',
  'thisYear',
] as const;
export type DateRangePreset = (typeof DATE_RANGE_PRESETS)[number];

export interface DateRange {
  /** Which preset this is, or `custom` for hand-picked days. */
  preset: DateRangePreset | 'custom';
  /** First and last day, both included, as YYYY-MM-DD. Null means that end is open. */
  from: string | null;
  to: string | null;
}

export const ALL_TIME: DateRange = { preset: 'all', from: null, to: null };

/** The calendar day it is in Rwanda right now. */
export function platformToday(now: Date = new Date()): string {
  return new Date(now.getTime() + PLATFORM_OFFSET_MS).toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to`, counting both ends. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
}

export function isDay(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    DAY_PATTERN.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
  );
}

/** What a preset covers as of `today`. Rolling presets end today. */
export function presetRange(preset: DateRangePreset, today: string = platformToday()): DateRange {
  const year = today.slice(0, 4);
  const month = today.slice(0, 7);
  switch (preset) {
    case 'all':
      return ALL_TIME;
    case 'today':
      return { preset, from: today, to: today };
    case 'yesterday': {
      const day = addDays(today, -1);
      return { preset, from: day, to: day };
    }
    case 'last7':
      return { preset, from: addDays(today, -6), to: today };
    case 'last30':
      return { preset, from: addDays(today, -29), to: today };
    case 'last90':
      return { preset, from: addDays(today, -89), to: today };
    case 'thisMonth':
      return { preset, from: `${month}-01`, to: today };
    case 'lastMonth': {
      const lastDay = addDays(`${month}-01`, -1);
      return { preset, from: `${lastDay.slice(0, 7)}-01`, to: lastDay };
    }
    case 'thisYear':
      return { preset, from: `${year}-01-01`, to: today };
  }
}

/**
 * The range as of now. A preset is re-resolved, so a page left open overnight
 * rolls "Last 7 days" forward instead of quietly showing yesterday's week; a
 * custom range is what the administrator picked and stays put.
 */
export function resolveRange(range: DateRange, today: string = platformToday()): DateRange {
  return range.preset === 'custom' ? range : presetRange(range.preset, today);
}

/** A hand-picked range, with the ends put in order. Either end may be left open. */
export function customRange(from: string | null, to: string | null): DateRange {
  const start = isDay(from) ? from : null;
  const end = isDay(to) ? to : null;
  if (!start && !end) return ALL_TIME;
  if (start && end && start > end) return { preset: 'custom', from: end, to: start };
  return { preset: 'custom', from: start, to: end };
}

export function isAllTime(range: DateRange): boolean {
  return !range.from && !range.to;
}

/** The range as the list endpoints take it. Empty for "all time". */
export function rangeParams(range: DateRange): { dateFrom?: string; dateTo?: string } {
  const params: { dateFrom?: string; dateTo?: string } = {};
  if (range.from) params.dateFrom = range.from;
  if (range.to) params.dateTo = range.to;
  return params;
}

/**
 * Whether something dated `value` falls in the range — for lists that are
 * loaded whole and filtered in the browser. With a range set, an undated row is
 * left out: it cannot be said to have happened in it.
 */
export function isInRange(value: string | Date | null | undefined, range: DateRange): boolean {
  if (isAllTime(range)) return true;
  if (!value) return false;
  const at = new Date(value).getTime();
  if (Number.isNaN(at)) return false;
  if (range.from && at < Date.parse(`${range.from}T00:00:00${PLATFORM_UTC_OFFSET}`)) return false;
  if (range.to && at >= Date.parse(`${addDays(range.to, 1)}T00:00:00${PLATFORM_UTC_OFFSET}`)) {
    return false;
  }
  return true;
}

// ── In the URL ────────────────────────────────────────────────────────────────

const PARAM_PRESET = 'range';
const PARAM_FROM = 'from';
const PARAM_TO = 'to';

const isPreset = (value: string | null): value is DateRangePreset =>
  !!value && (DATE_RANGE_PRESETS as readonly string[]).includes(value);

/**
 * Read a range off a query string: `?range=last30`, or `?from=…&to=…` for
 * hand-picked days. Anything unreadable falls back to the page's default rather
 * than to an error — a mangled link should still open the page.
 */
export function rangeFromSearch(
  search: string,
  fallback: DateRangePreset = 'all',
  today: string = platformToday(),
): DateRange {
  const params = new URLSearchParams(search);
  const preset = params.get(PARAM_PRESET);
  if (isPreset(preset)) return presetRange(preset, today);

  const from = params.get(PARAM_FROM);
  const to = params.get(PARAM_TO);
  if (isDay(from) || isDay(to)) return customRange(from, to);

  return presetRange(fallback, today);
}

/**
 * The query-string entries that carry a range. The page's own default is
 * written as nothing at all, so an untouched page keeps a clean address.
 */
export function rangeToSearch(
  range: DateRange,
  fallback: DateRangePreset = 'all',
): Record<string, string> {
  if (range.preset !== 'custom') {
    return range.preset === fallback ? {} : { [PARAM_PRESET]: range.preset };
  }
  const out: Record<string, string> = {};
  if (range.from) out[PARAM_FROM] = range.from;
  if (range.to) out[PARAM_TO] = range.to;
  return out;
}

/** `search` with its range entries replaced by `range`. Other entries are kept. */
export function withRangeInSearch(
  search: string,
  range: DateRange,
  fallback: DateRangePreset = 'all',
): string {
  const params = new URLSearchParams(search);
  for (const key of [PARAM_PRESET, PARAM_FROM, PARAM_TO]) params.delete(key);
  for (const [key, value] of Object.entries(rangeToSearch(range, fallback))) params.set(key, value);
  const out = params.toString();
  return out ? `?${out}` : '';
}

/**
 * A link to another admin page that opens it on the same range. List pages
 * default to "all time", so the range is always spelled out.
 */
export function hrefWithRange(href: string, range: DateRange): string {
  const [path, query = ''] = href.split('?');
  return `${path}${withRangeInSearch(query ? `?${query}` : '', range, 'all')}`;
}

// ── For people ────────────────────────────────────────────────────────────────

/** Arabic month names with Latin digits, matching the rest of the admin panel. */
export function dateLocale(locale: string): string {
  if (locale === 'ar') return 'ar-u-nu-latn';
  // Kinyarwanda has no month names in most browsers; English reads fine there.
  return 'en-GB';
}

/** A calendar day for display: "22 Dec 2026" (or without the year). */
export function formatDay(day: string, locale: string, withYear = true): string {
  return new Intl.DateTimeFormat(dateLocale(locale), {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** "1 – 22 Dec 2026", "28 Nov – 22 Dec 2026", "22 Dec 2026". Empty for all time. */
export function formatRange(range: Pick<DateRange, 'from' | 'to'>, locale: string): string {
  const { from, to } = range;
  if (from && to) {
    if (from === to) return formatDay(from, locale);
    const sameYear = from.slice(0, 4) === to.slice(0, 4);
    return `${formatDay(from, locale, !sameYear)} – ${formatDay(to, locale)}`;
  }
  if (from) return `${formatDay(from, locale)} →`;
  if (to) return `→ ${formatDay(to, locale)}`;
  return '';
}
