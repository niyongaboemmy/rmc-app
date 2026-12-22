import { BadRequestException } from '@nestjs/common';

import {
  addDays,
  daysBetween,
  parseDay,
  startOfDay,
  today as kigaliToday,
} from '../common/utils/date-range';

/** How finely a range is cut for a chart. */
export type Bucket = 'day' | 'week' | 'month';

/**
 * The period the dashboard is looking at, resolved once so every figure on the
 * page is cut from the same slice.
 */
export interface OverviewRange {
  /** First and last calendar day (Rwanda time), both included. */
  from: string;
  to: string;
  days: number;
  /** The period of the same length immediately before, for "vs previous". */
  previousFrom: string;
  previousTo: string;
  bucket: Bucket;
  /** The first day of each bucket, oldest first. Every series lines up with this. */
  buckets: string[];
}

/** The same range as instants, for SQL. Ends are exclusive. */
export interface RangeBounds {
  start: Date;
  end: Date;
  previousStart: Date;
}

const DEFAULT_DAYS = 30;
/** A chart of more than ten years of days helps nobody and costs a real query. */
const MAX_DAYS = 3660;

/** Daily points stay readable up to about six weeks; then weeks; then months. */
function bucketFor(days: number): Bucket {
  if (days <= 45) return 'day';
  if (days <= 200) return 'week';
  return 'month';
}

/** The Monday on or before `day` — Postgres' `date_trunc('week', …)`. */
function startOfWeek(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(day, -((weekday + 6) % 7));
}

function startOfMonth(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

function nextMonth(day: string): string {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
}

/** The key Postgres gives a row's bucket, for a day inside it. */
export function bucketKey(day: string, bucket: Bucket): string {
  if (bucket === 'week') return startOfWeek(day);
  if (bucket === 'month') return startOfMonth(day);
  return day;
}

function bucketsBetween(from: string, to: string, bucket: Bucket): string[] {
  const keys: string[] = [];
  let cursor = bucketKey(from, bucket);
  while (cursor <= to) {
    keys.push(cursor);
    cursor =
      bucket === 'day'
        ? addDays(cursor, 1)
        : bucket === 'week'
          ? addDays(cursor, 7)
          : nextMonth(cursor);
  }
  return keys;
}

/**
 * Resolve `from`/`to` off the query string. With neither, the last 30 days up
 * to today; with one, the other end is filled in so the range is never open —
 * a chart needs both ends.
 */
export function resolveOverviewRange(
  query: { from?: string; to?: string },
  now: Date = new Date(),
): OverviewRange {
  const todayKey = kigaliToday(now);
  const to = parseDay(query.to, 'to') ?? todayKey;
  const from = parseDay(query.from, 'from') ?? addDays(to, -(DEFAULT_DAYS - 1));

  if (from > to) throw new BadRequestException('from must not be after to');
  const days = daysBetween(from, to);
  if (days > MAX_DAYS) {
    throw new BadRequestException(`The range may not be longer than ${MAX_DAYS} days`);
  }

  const bucket = bucketFor(days);
  return {
    from,
    to,
    days,
    previousFrom: addDays(from, -days),
    previousTo: addDays(from, -1),
    bucket,
    buckets: bucketsBetween(from, to, bucket),
  };
}

export function boundsOf(range: OverviewRange): RangeBounds {
  return {
    start: startOfDay(range.from),
    end: startOfDay(addDays(range.to, 1)),
    previousStart: startOfDay(range.previousFrom),
  };
}

/** Lay sparse `{bucket: value}` rows onto the range's buckets, zero where empty. */
export function alignSeries(range: OverviewRange, values: Map<string, number>): number[] {
  return range.buckets.map((key) => values.get(key) ?? 0);
}
