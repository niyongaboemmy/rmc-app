import {
  ALL_TIME,
  customRange,
  daysBetween,
  formatRange,
  hrefWithRange,
  isDay,
  isInRange,
  platformToday,
  presetRange,
  rangeFromSearch,
  rangeParams,
  resolveRange,
  withRangeInSearch,
} from './dateRange';

describe('platformToday', () => {
  it('is the calendar day in Rwanda, not in UTC', () => {
    // 22:30 UTC on the 21st is already 00:30 on the 22nd in Kigali.
    expect(platformToday(new Date('2026-12-21T22:30:00Z'))).toBe('2026-12-22');
    expect(platformToday(new Date('2026-12-21T21:59:59Z'))).toBe('2026-12-21');
  });
});

describe('presetRange', () => {
  const today = '2026-03-15';

  it('counts today in the rolling presets', () => {
    expect(presetRange('today', today)).toEqual({ preset: 'today', from: today, to: today });
    expect(presetRange('last7', today)).toMatchObject({ from: '2026-03-09', to: today });
    expect(presetRange('last30', today)).toMatchObject({ from: '2026-02-14', to: today });
    expect(daysBetween('2026-02-14', today)).toBe(30);
  });

  it('gives yesterday as a single day', () => {
    expect(presetRange('yesterday', today)).toMatchObject({ from: '2026-03-14', to: '2026-03-14' });
  });

  it('cuts calendar months and years', () => {
    expect(presetRange('thisMonth', today)).toMatchObject({ from: '2026-03-01', to: today });
    expect(presetRange('lastMonth', today)).toMatchObject({ from: '2026-02-01', to: '2026-02-28' });
    expect(presetRange('thisYear', today)).toMatchObject({ from: '2026-01-01', to: today });
  });

  it('reaches back across a year for last month in January', () => {
    expect(presetRange('lastMonth', '2027-01-05')).toMatchObject({
      from: '2026-12-01',
      to: '2026-12-31',
    });
  });

  it('leaves all time open at both ends', () => {
    expect(presetRange('all', today)).toEqual(ALL_TIME);
  });
});

describe('resolveRange', () => {
  it('rolls a preset forward and leaves a custom range where it was put', () => {
    const stale = presetRange('last7', '2026-03-15');
    expect(resolveRange(stale, '2026-03-16')).toMatchObject({ from: '2026-03-10', to: '2026-03-16' });

    const picked = customRange('2026-01-01', '2026-01-31');
    expect(resolveRange(picked, '2026-03-16')).toEqual(picked);
  });
});

describe('customRange', () => {
  it('puts the ends in order', () => {
    expect(customRange('2026-02-10', '2026-02-01')).toEqual({
      preset: 'custom',
      from: '2026-02-01',
      to: '2026-02-10',
    });
  });

  it('allows one open end and falls back to all time with none', () => {
    expect(customRange('2026-02-01', null)).toEqual({ preset: 'custom', from: '2026-02-01', to: null });
    expect(customRange(null, null)).toEqual(ALL_TIME);
  });

  it('drops days that are not on the calendar', () => {
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('2026-2-3')).toBe(false);
    expect(customRange('2026-02-30', 'nonsense')).toEqual(ALL_TIME);
  });
});

describe('rangeParams', () => {
  it('sends nothing for all time', () => {
    expect(rangeParams(ALL_TIME)).toEqual({});
  });

  it('sends the ends that are set', () => {
    expect(rangeParams(presetRange('last7', '2026-03-15'))).toEqual({
      dateFrom: '2026-03-09',
      dateTo: '2026-03-15',
    });
    expect(rangeParams(customRange(null, '2026-03-15'))).toEqual({ dateTo: '2026-03-15' });
  });
});

describe('isInRange', () => {
  const march15 = customRange('2026-03-15', '2026-03-15');

  it('cuts the day in Rwanda time', () => {
    // 22:00 UTC on the 14th is midnight on the 15th in Kigali.
    expect(isInRange('2026-03-14T22:00:00Z', march15)).toBe(true);
    expect(isInRange('2026-03-14T21:59:59Z', march15)).toBe(false);
    expect(isInRange('2026-03-15T21:59:59Z', march15)).toBe(true);
    expect(isInRange('2026-03-15T22:00:00Z', march15)).toBe(false);
  });

  it('includes the whole of the last day', () => {
    const week = customRange('2026-03-09', '2026-03-15');
    expect(isInRange('2026-03-15T18:00:00+02:00', week)).toBe(true);
    expect(isInRange('2026-03-16T00:00:00+02:00', week)).toBe(false);
  });

  it('lets everything through for all time, dated or not', () => {
    expect(isInRange(null, ALL_TIME)).toBe(true);
    expect(isInRange('2019-01-01T00:00:00Z', ALL_TIME)).toBe(true);
  });

  it('leaves out what has no date once a range is set', () => {
    expect(isInRange(null, march15)).toBe(false);
    expect(isInRange('not a date', march15)).toBe(false);
  });

  it('honours an open end', () => {
    const since = customRange('2026-03-15', null);
    expect(isInRange('2030-01-01T00:00:00Z', since)).toBe(true);
    expect(isInRange('2026-03-01T00:00:00Z', since)).toBe(false);
  });
});

describe('the range in a URL', () => {
  const today = '2026-03-15';

  it('reads a preset, and re-resolves it as of today', () => {
    expect(rangeFromSearch('?range=last7', 'all', today)).toEqual(presetRange('last7', today));
  });

  it('reads hand-picked days', () => {
    expect(rangeFromSearch('?from=2026-01-01&to=2026-01-31', 'all', today)).toEqual({
      preset: 'custom',
      from: '2026-01-01',
      to: '2026-01-31',
    });
  });

  it('falls back to the page default on anything unreadable', () => {
    expect(rangeFromSearch('', 'all', today)).toEqual(ALL_TIME);
    expect(rangeFromSearch('?range=fortnight', 'last30', today)).toEqual(presetRange('last30', today));
    expect(rangeFromSearch('?from=tomorrow', 'all', today)).toEqual(ALL_TIME);
  });

  it('writes nothing for the page default and keeps other entries', () => {
    expect(withRangeInSearch('?tab=history&range=last7', ALL_TIME, 'all')).toBe('?tab=history');
    expect(withRangeInSearch('?tab=history', presetRange('last7', today), 'all')).toBe(
      '?tab=history&range=last7',
    );
  });

  it('replaces a preset with custom days and back', () => {
    const custom = customRange('2026-01-01', '2026-01-31');
    expect(withRangeInSearch('?range=last7', custom)).toBe('?from=2026-01-01&to=2026-01-31');
    expect(withRangeInSearch('?from=2026-01-01&to=2026-01-31', presetRange('today', today))).toBe(
      '?range=today',
    );
  });

  it('survives a round trip', () => {
    for (const range of [presetRange('lastMonth', today), customRange('2026-01-01', null)]) {
      expect(rangeFromSearch(withRangeInSearch('', range), 'all', today)).toEqual(range);
    }
  });

  it('builds a link that opens another page on the same range', () => {
    const last30 = presetRange('last30', today);
    expect(hrefWithRange('/en/admin/marriage', last30)).toBe('/en/admin/marriage?range=last30');
    expect(hrefWithRange('/en/admin/donations?tab=history', last30)).toBe(
      '/en/admin/donations?tab=history&range=last30',
    );
    expect(hrefWithRange('/en/admin/marriage', ALL_TIME)).toBe('/en/admin/marriage');
  });
});

describe('formatRange', () => {
  it('says the year once when both ends share it', () => {
    expect(formatRange({ from: '2026-11-28', to: '2026-12-22' }, 'en')).toBe('28 Nov – 22 Dec 2026');
    expect(formatRange({ from: '2025-12-28', to: '2026-01-03' }, 'en')).toBe(
      '28 Dec 2025 – 3 Jan 2026',
    );
  });

  it('shows a single day once', () => {
    expect(formatRange({ from: '2026-12-22', to: '2026-12-22' }, 'en')).toBe('22 Dec 2026');
  });

  it('is empty for all time', () => {
    expect(formatRange(ALL_TIME, 'en')).toBe('');
  });
});
