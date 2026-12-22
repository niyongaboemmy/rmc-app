import { BadRequestException } from '@nestjs/common';

import { alignSeries, boundsOf, bucketKey, resolveOverviewRange } from './overview-range';

/** 22 December 2026, mid-afternoon in Kigali. */
const NOW = new Date('2026-12-22T13:00:00Z');

describe('overview range', () => {
  it('defaults to the last 30 days ending today in Rwanda', () => {
    const range = resolveOverviewRange({}, NOW);
    expect(range.to).toBe('2026-12-22');
    expect(range.from).toBe('2026-11-23');
    expect(range.days).toBe(30);
    expect(range.bucket).toBe('day');
    expect(range.buckets).toHaveLength(30);
    expect(range.buckets[0]).toBe('2026-11-23');
    expect(range.buckets[29]).toBe('2026-12-22');
  });

  it('takes "today" from Kigali, not UTC', () => {
    // 22:30 UTC on the 22nd is 00:30 on the 23rd in Kigali.
    expect(resolveOverviewRange({}, new Date('2026-12-22T22:30:00Z')).to).toBe('2026-12-23');
  });

  it('compares against the period of equal length immediately before', () => {
    const range = resolveOverviewRange({ from: '2026-12-01', to: '2026-12-07' }, NOW);
    expect(range.days).toBe(7);
    expect(range.previousFrom).toBe('2026-11-24');
    expect(range.previousTo).toBe('2026-11-30');
  });

  it('cuts in Kigali days: the range ends at the midnight after its last day', () => {
    const bounds = boundsOf(resolveOverviewRange({ from: '2026-12-01', to: '2026-12-07' }, NOW));
    expect(bounds.start.toISOString()).toBe('2026-11-30T22:00:00.000Z');
    expect(bounds.end.toISOString()).toBe('2026-12-07T22:00:00.000Z');
    expect(bounds.previousStart.toISOString()).toBe('2026-11-23T22:00:00.000Z');
  });

  it('switches to weeks, then months, as the range grows', () => {
    const quarter = resolveOverviewRange({ from: '2026-10-01', to: '2026-12-22' }, NOW);
    expect(quarter.bucket).toBe('week');
    // 1 October 2026 is a Thursday: its week starts on Monday 28 September.
    expect(quarter.buckets[0]).toBe('2026-09-28');
    expect(quarter.buckets[quarter.buckets.length - 1]).toBe('2026-12-21');

    const year = resolveOverviewRange({ from: '2026-01-15', to: '2026-12-22' }, NOW);
    expect(year.bucket).toBe('month');
    expect(year.buckets).toHaveLength(12);
    expect(year.buckets[0]).toBe('2026-01-01');
    expect(year.buckets[11]).toBe('2026-12-01');
  });

  it('keys a day by the Monday of its week and the first of its month', () => {
    expect(bucketKey('2026-12-27', 'week')).toBe('2026-12-21'); // a Sunday
    expect(bucketKey('2026-12-21', 'week')).toBe('2026-12-21'); // a Monday
    expect(bucketKey('2026-12-22', 'month')).toBe('2026-12-01');
    expect(bucketKey('2026-12-22', 'day')).toBe('2026-12-22');
  });

  it('lays sparse counts onto every bucket, with zeros where nothing happened', () => {
    const range = resolveOverviewRange({ from: '2026-12-01', to: '2026-12-04' }, NOW);
    const series = alignSeries(
      range,
      new Map([
        ['2026-12-02', 3],
        ['2026-12-04', 1],
      ]),
    );
    expect(series).toEqual([0, 3, 0, 1]);
  });

  it('refuses a range that is backwards, malformed or absurdly long', () => {
    expect(() => resolveOverviewRange({ from: '2026-12-02', to: '2026-12-01' }, NOW)).toThrow(
      BadRequestException,
    );
    expect(() => resolveOverviewRange({ from: 'last week' }, NOW)).toThrow(BadRequestException);
    expect(() => resolveOverviewRange({ from: '2000-01-01', to: '2026-12-22' }, NOW)).toThrow(
      /longer/,
    );
  });
});
