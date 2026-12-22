import { BadRequestException } from '@nestjs/common';
import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';

/**
 * Date-range filtering for the admin panel, in one place.
 *
 * A "day" here is a calendar day in Rwanda. The six list endpoints that grew a
 * `dateFrom`/`dateTo` filter each compared against UTC midnight instead, so an
 * application submitted at 00:30 in Kigali landed on the previous day — and a
 * count on the dashboard could disagree with the list it links to. Every list
 * and every dashboard figure now cuts days through this file, so they agree.
 */

/** Rwanda keeps UTC+2 all year (no daylight saving), so a fixed offset is exact. */
export const PLATFORM_TIME_ZONE = 'Africa/Kigali';
const PLATFORM_UTC_OFFSET = '+02:00';
const PLATFORM_OFFSET_MS = 2 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** The filter as it arrives on the query string: calendar days, both inclusive. */
export interface DateRangeFilter {
  dateFrom?: string;
  dateTo?: string;
}

/** The same filter as instants: `start` inclusive, `endExclusive` exclusive. */
export interface ResolvedDateRange {
  start?: Date;
  endExclusive?: Date;
}

/**
 * `2026-12-01` from `2026-12-01` or from a full ISO timestamp. Anything else is
 * the caller's mistake and is said so, rather than reaching Postgres as text.
 */
export function parseDay(value: string | undefined, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  const trimmed = String(value).trim();
  if (!trimmed) return undefined;
  const day = trimmed.slice(0, 10);
  if (!DAY_PATTERN.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) {
    throw new BadRequestException(`${field} must be a date in the form YYYY-MM-DD`);
  }
  // `2026-02-31` parses (JS rolls it into March); a day that does not round-trip
  // is not a day on the calendar.
  if (new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) {
    throw new BadRequestException(`${field} is not a valid calendar date`);
  }
  return day;
}

/** The first instant of a calendar day in Rwanda. */
export function startOfDay(day: string): Date {
  return new Date(`${day}T00:00:00${PLATFORM_UTC_OFFSET}`);
}

/** The calendar day `days` after (or before) `day`. */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to`, counting both ends. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
}

/** The calendar day it is in Rwanda at `now`. */
export function today(now: Date = new Date()): string {
  return new Date(now.getTime() + PLATFORM_OFFSET_MS).toISOString().slice(0, 10);
}

/** Turn the query-string filter into instants. Either end may be open. */
export function resolveDateRange(filter: DateRangeFilter): ResolvedDateRange {
  const from = parseDay(filter.dateFrom, 'dateFrom');
  const to = parseDay(filter.dateTo, 'dateTo');
  if (from && to && from > to) {
    throw new BadRequestException('dateFrom must not be after dateTo');
  }
  return {
    start: from ? startOfDay(from) : undefined,
    // The end day is included in full: up to, not including, the next midnight.
    endExclusive: to ? startOfDay(addDays(to, 1)) : undefined,
  };
}

/**
 * Narrow a query to rows whose `column` falls in the range.
 *
 * `column` is written as the query builder expects it (`app.createdAt`). The
 * parameter names are derived from it so two ranges on one query do not
 * overwrite each other.
 */
export function applyDateRange<T extends ObjectLiteral>(
  qb: SelectQueryBuilder<T>,
  column: string,
  filter: DateRangeFilter,
): SelectQueryBuilder<T> {
  const { start, endExclusive } = resolveDateRange(filter);
  const key = column.replace(/\W+/g, '_');
  if (start) qb.andWhere(`${column} >= :${key}_from`, { [`${key}_from`]: start.toISOString() });
  if (endExclusive) {
    qb.andWhere(`${column} < :${key}_to`, { [`${key}_to`]: endExclusive.toISOString() });
  }
  return qb;
}

/** Whether an in-memory row's date falls in the range (for lists built without SQL). */
export function isWithinDateRange(
  value: Date | string | null | undefined,
  range: ResolvedDateRange,
): boolean {
  if (!range.start && !range.endExclusive) return true;
  if (!value) return false;
  const at = new Date(value).getTime();
  if (Number.isNaN(at)) return false;
  if (range.start && at < range.start.getTime()) return false;
  if (range.endExclusive && at >= range.endExclusive.getTime()) return false;
  return true;
}
