import { BadRequestException } from '@nestjs/common';

import {
  addDays,
  applyDateRange,
  daysBetween,
  isWithinDateRange,
  parseDay,
  resolveDateRange,
  startOfDay,
  today,
} from './date-range';

describe('date-range', () => {
  describe('parseDay', () => {
    it('takes a calendar day, or the day part of a full timestamp', () => {
      expect(parseDay('2026-12-01', 'dateFrom')).toBe('2026-12-01');
      expect(parseDay('2026-12-01T09:30:00.000Z', 'dateFrom')).toBe('2026-12-01');
    });

    it('treats a blank value as no filter', () => {
      expect(parseDay(undefined, 'dateFrom')).toBeUndefined();
      expect(parseDay('', 'dateFrom')).toBeUndefined();
      expect(parseDay('   ', 'dateFrom')).toBeUndefined();
    });

    it('refuses text that is not a date instead of passing it to the database', () => {
      expect(() => parseDay('yesterday', 'dateFrom')).toThrow(BadRequestException);
      expect(() => parseDay('01/12/2026', 'dateTo')).toThrow(/dateTo/);
    });

    it('refuses a day that is not on the calendar', () => {
      expect(() => parseDay('2026-02-31', 'dateFrom')).toThrow(BadRequestException);
      expect(() => parseDay('2026-13-01', 'dateFrom')).toThrow(BadRequestException);
    });
  });

  describe('days in Rwanda', () => {
    it('starts a day at midnight in Kigali, which is 22:00 UTC the evening before', () => {
      expect(startOfDay('2026-12-01').toISOString()).toBe('2026-11-30T22:00:00.000Z');
    });

    it('knows it is already tomorrow in Kigali late in the UTC evening', () => {
      expect(today(new Date('2026-12-01T21:59:00Z'))).toBe('2026-12-01');
      expect(today(new Date('2026-12-01T22:00:00Z'))).toBe('2026-12-02');
    });

    it('steps across month and year ends', () => {
      expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
      expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
      expect(daysBetween('2026-12-01', '2026-12-01')).toBe(1);
      expect(daysBetween('2026-12-01', '2026-12-31')).toBe(31);
    });
  });

  describe('resolveDateRange', () => {
    it('includes the whole of the last day', () => {
      const range = resolveDateRange({ dateFrom: '2026-12-01', dateTo: '2026-12-01' });
      expect(range.start?.toISOString()).toBe('2026-11-30T22:00:00.000Z');
      expect(range.endExclusive?.toISOString()).toBe('2026-12-01T22:00:00.000Z');
    });

    it('leaves an end open when it is not given', () => {
      expect(resolveDateRange({})).toEqual({ start: undefined, endExclusive: undefined });
      expect(resolveDateRange({ dateFrom: '2026-12-01' }).endExclusive).toBeUndefined();
      expect(resolveDateRange({ dateTo: '2026-12-01' }).start).toBeUndefined();
    });

    it('refuses a range that ends before it starts', () => {
      expect(() => resolveDateRange({ dateFrom: '2026-12-02', dateTo: '2026-12-01' })).toThrow(
        BadRequestException,
      );
    });
  });

  describe('applyDateRange', () => {
    const builder = () => {
      const qb = { andWhere: jest.fn() };
      qb.andWhere.mockReturnValue(qb);
      return qb;
    };

    it('adds nothing when no range is asked for', () => {
      const qb = builder();
      applyDateRange(qb as never, 'app.createdAt', {});
      expect(qb.andWhere).not.toHaveBeenCalled();
    });

    it('bounds the column from the first midnight up to, not including, the next', () => {
      const qb = builder();
      applyDateRange(qb as never, 'app.createdAt', {
        dateFrom: '2026-12-01',
        dateTo: '2026-12-03',
      });
      expect(qb.andWhere).toHaveBeenCalledWith('app.createdAt >= :app_createdAt_from', {
        app_createdAt_from: '2026-11-30T22:00:00.000Z',
      });
      expect(qb.andWhere).toHaveBeenCalledWith('app.createdAt < :app_createdAt_to', {
        app_createdAt_to: '2026-12-03T22:00:00.000Z',
      });
    });

    it('names its parameters after the column, so two ranges on one query do not collide', () => {
      const qb = builder();
      applyDateRange(qb as never, 'a.created_at', { dateFrom: '2026-12-01' });
      applyDateRange(qb as never, 'COALESCE(mp.registered_at, mp.created_at)', {
        dateFrom: '2026-12-05',
      });
      const names = qb.andWhere.mock.calls.map(([, params]) => Object.keys(params)[0]);
      expect(new Set(names).size).toBe(2);
      for (const name of names) expect(name).toMatch(/^\w+$/);
    });
  });

  describe('isWithinDateRange', () => {
    const range = resolveDateRange({ dateFrom: '2026-12-01', dateTo: '2026-12-01' });

    it('keeps what happened during the day in Kigali and drops the rest', () => {
      expect(isWithinDateRange('2026-11-30T22:00:00Z', range)).toBe(true);
      expect(isWithinDateRange('2026-12-01T21:59:59Z', range)).toBe(true);
      expect(isWithinDateRange('2026-11-30T21:59:59Z', range)).toBe(false);
      expect(isWithinDateRange('2026-12-01T22:00:00Z', range)).toBe(false);
    });

    it('keeps everything when there is no range, and nothing undated when there is one', () => {
      expect(isWithinDateRange(null, {})).toBe(true);
      expect(isWithinDateRange(null, range)).toBe(false);
      expect(isWithinDateRange('not a date', range)).toBe(false);
    });
  });
});
