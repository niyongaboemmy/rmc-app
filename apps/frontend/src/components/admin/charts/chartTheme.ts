import type { OutcomeKey, OverviewBucket, OverviewRange } from '@/lib/adminOverviewApi';
import { addDays, dateLocale } from '@/lib/dateRange';

/**
 * What every chart in the admin panel is drawn with.
 *
 * One series is always the brand green. The five outcome colours were checked
 * as a set, in this order, for colour-blind separation between neighbours:
 * green next to red is the pair that fails, which is why the neutral "other"
 * sits between them and why `OUTCOME_KEYS` must be drawn in its own order.
 * Amber does not reach 3:1 against white on its own, so a bar is never the only
 * place a count is shown — every outcome also appears as a labelled number.
 */
export const CHART = {
  series: '#1A7A4A',
  /** A series that is context, not the subject. */
  muted: '#9ca3af',
  grid: '#eef0f2',
  baseline: '#d9dde2',
  axisText: '#8b93a1',
  hoverBand: '#f4f6f5',
  surface: '#ffffff',
} as const;

export const OUTCOME_COLORS: Record<OutcomeKey, string> = {
  awaiting: '#f2a600',
  inProgress: '#257de0',
  approved: '#1A7A4A',
  other: '#9ca3af',
  rejected: '#dc3c3d',
};

// ── Numbers ───────────────────────────────────────────────────────────────────

/** Whole numbers with separators: 1,250. */
export function formatNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(dateLocale(locale), { maximumFractionDigits: 0 }).format(value);
}

/** Short form for axis ticks and tight spaces: 1.2K, 3.4M. */
export function formatCompact(value: number, locale: string): string {
  if (Math.abs(value) < 1000) return formatNumber(value, locale);
  return new Intl.NumberFormat(dateLocale(locale), {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value);
}

/**
 * A headline amount: written out in full while it fits its tile, shortened
 * once it would not (ten million and up). The table view and the tooltips
 * always give the full figure.
 */
export function formatHeadline(value: number, locale: string): string {
  return Math.abs(value) >= 10_000_000 ? formatCompact(value, locale) : formatNumber(value, locale);
}

/**
 * Axis ticks from zero up to a round number at or above `max`, in steps of
 * 1, 2 or 5 times a power of ten — never a fraction, since everything charted
 * here is a count or a whole amount.
 */
export function niceTicks(max: number, target = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const rough = max / target;
  const power = Math.pow(10, Math.floor(Math.log10(rough)));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough) ?? 10 * power);
  const ticks: number[] = [];
  for (let value = 0; value < max + step; value += step) {
    ticks.push(value);
    if (value >= max) break;
  }
  return ticks;
}

/** How a figure moved against the period before. Null when there is nothing to compare. */
export function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

// ── Buckets ───────────────────────────────────────────────────────────────────

function lastDayOfMonth(day: string): string {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
  return addDays(next, -1);
}

/**
 * The days one bucket covers, clipped to the range: a range that starts on a
 * Thursday has a first "week" of four days, and saying otherwise would send a
 * drill-down to records the chart never counted.
 */
export function bucketSpan(range: OverviewRange, index: number): { from: string; to: string } {
  const start = range.buckets[index];
  const end =
    range.bucket === 'day'
      ? start
      : range.bucket === 'week'
        ? addDays(start, 6)
        : lastDayOfMonth(start);
  return {
    from: start < range.from ? range.from : start,
    to: end > range.to ? range.to : end,
  };
}

const utcDate = (day: string) => new Date(`${day}T00:00:00Z`);

/** The short label under the axis: "14 Dec", or "Dec" / "Dec 26" for months. */
export function bucketTick(day: string, bucket: OverviewBucket, locale: string, withYear = false): string {
  const options: Intl.DateTimeFormatOptions =
    bucket === 'month'
      ? { month: 'short', ...(withYear ? { year: '2-digit' } : {}) }
      : { day: 'numeric', month: 'short' };
  return new Intl.DateTimeFormat(dateLocale(locale), { ...options, timeZone: 'UTC' }).format(utcDate(day));
}

/** The full name of a bucket, for tooltips and the table view. */
export function bucketTitle(range: OverviewRange, index: number, locale: string): string {
  const { from, to } = bucketSpan(range, index);
  const format = (day: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(dateLocale(locale), { ...options, timeZone: 'UTC' }).format(utcDate(day));

  if (range.bucket === 'day') {
    return format(from, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }
  if (range.bucket === 'month' && from.slice(8) === '01' && to === lastDayOfMonth(from)) {
    return format(from, { month: 'long', year: 'numeric' });
  }
  if (from === to) return format(from, { day: 'numeric', month: 'short', year: 'numeric' });
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${format(from, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })} – ${format(to, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

/** Add several aligned series into one. Missing series count as nothing. */
export function sumSeries(series: Array<number[] | undefined>, length: number): number[] {
  const total = new Array<number>(length).fill(0);
  for (const values of series) {
    if (!values) continue;
    for (let i = 0; i < length; i += 1) total[i] += values[i] ?? 0;
  }
  return total;
}
