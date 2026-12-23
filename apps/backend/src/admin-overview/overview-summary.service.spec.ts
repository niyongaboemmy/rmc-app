import { Logger } from '@nestjs/common';

import { AdminOverviewService, PENDING_SECTIONS } from './admin-overview.service';
import { OverviewSummaryService } from './overview-summary.service';
import { Permission } from '../common/types/permissions.enum';
import { realDonationSql } from '../payments/real-payments';

/** 22 December 2026, mid-afternoon in Kigali. */
const NOW = new Date('2026-12-22T13:00:00Z');
const WEEK = { from: '2026-12-16', to: '2026-12-22' };

type Raw = Record<string, unknown>;

/**
 * A repository that answers whatever it is asked with canned rows, and keeps
 * the SQL fragments it was handed so a test can read what was asked.
 */
function fakeRepo(answers: { one?: Raw; many?: Raw[]; rows?: Raw[]; count?: number } = {}) {
  const sql: string[] = [];
  const builder = () => {
    const qb: Record<string, jest.Mock> = {};
    for (const method of [
      'select',
      'addSelect',
      'where',
      'andWhere',
      'groupBy',
      'addGroupBy',
      'setParameters',
      'orderBy',
    ]) {
      qb[method] = jest.fn((...args: unknown[]) => {
        if (typeof args[0] === 'string') sql.push(args[0]);
        return qb;
      });
    }
    qb.getRawOne = jest.fn().mockResolvedValue(answers.one ?? {});
    qb.getRawMany = jest.fn().mockResolvedValue(answers.many ?? []);
    return qb;
  };
  return {
    sql,
    createQueryBuilder: jest.fn(builder),
    find: jest.fn().mockResolvedValue(answers.rows ?? []),
    count: jest.fn().mockResolvedValue(answers.count ?? 0),
  };
}

type Repo = ReturnType<typeof fakeRepo>;

const REPO_ORDER = [
  'members',
  'marriage',
  'goodConduct',
  'tenders',
  'scholarships',
  'jobs',
  'hajj',
  'funeral',
  'dawahQuestions',
  'donations',
  'inbox',
  'users',
  'mosques',
  'schools',
  'subscribers',
] as const;

function build(overrides: Partial<Record<(typeof REPO_ORDER)[number], Repo>> = {}) {
  const repos = Object.fromEntries(
    REPO_ORDER.map((key) => [key, overrides[key] ?? fakeRepo()]),
  ) as Record<(typeof REPO_ORDER)[number], Repo>;
  const funeral = {
    getStats: jest
      .fn()
      .mockResolvedValue({ total: 4, pending: 3, completed: 1, terminalKey: 'buried' }),
  };

  // The real pending service, so "who may see what" is the production rule.
  const overview = new AdminOverviewService(
    repos.members as never,
    repos.marriage as never,
    repos.goodConduct as never,
    repos.tenders as never,
    repos.scholarships as never,
    repos.jobs as never,
    repos.hajj as never,
    repos.dawahQuestions as never,
    funeral as never,
  );
  const service = new OverviewSummaryService(
    overview,
    funeral as never,
    repos.members as never,
    repos.marriage as never,
    repos.goodConduct as never,
    repos.tenders as never,
    repos.scholarships as never,
    repos.jobs as never,
    repos.hajj as never,
    repos.funeral as never,
    repos.dawahQuestions as never,
    repos.donations as never,
    repos.inbox as never,
    repos.users as never,
    repos.mosques as never,
    repos.schools as never,
    repos.subscribers as never,
  );
  return { service, repos, funeral };
}

const SUPERADMIN = { role: 'superadmin', permissions: [] };

describe('OverviewSummaryService', () => {
  describe('summary', () => {
    it('gives a superadmin every service, the money, the inbox and the registers', async () => {
      const { service } = build();
      const summary = await service.summary(SUPERADMIN, WEEK, NOW);

      expect(Object.keys(summary.services).sort()).toEqual([...PENDING_SECTIONS].sort());
      expect(summary.donations).toBeDefined();
      expect(summary.inbox).toBeDefined();
      expect(Object.keys(summary.directory).sort()).toEqual([
        'mosques',
        'schools',
        'subscribers',
        'users',
      ]);
      expect(summary.range).toMatchObject({ from: '2026-12-16', to: '2026-12-22', days: 7 });
    });

    it('answers only for what the caller can open, and does not query the rest', async () => {
      const { service, repos } = build();
      const summary = await service.summary(
        { role: 'marriage_officer', permissions: [Permission.MARRIAGE_VIEW] },
        WEEK,
        NOW,
      );

      // Absent, not zero: the size of a queue is itself information.
      expect(Object.keys(summary.services)).toEqual(['marriage']);
      expect(summary.donations).toBeUndefined();
      expect(summary.inbox).toBeUndefined();
      expect(summary.directory).toEqual({});
      for (const key of ['members', 'tenders', 'donations', 'inbox', 'users', 'mosques'] as const) {
        expect(repos[key].createQueryBuilder).not.toHaveBeenCalled();
      }
    });

    it('gives a caller with no admin permission an empty answer', async () => {
      const { service } = build();
      const summary = await service.summary({ role: 'member', permissions: [] }, WEEK, NOW);
      expect(summary.services).toEqual({});
      expect(summary.directory).toEqual({});
    });

    it('reads counts, the per-day series and where the requests stand', async () => {
      const marriage = fakeRepo({
        one: { total: '40', received: '5', previous: '2' },
        many: [
          { bucket: '2026-12-16', status: 'submitted', count: '2' },
          { bucket: '2026-12-18', status: 'approved', count: '1' },
          { bucket: '2026-12-18', status: 'amendments_requested', count: '1' },
          { bucket: '2026-12-22', status: 'draft', count: '1' },
        ],
        count: 3,
      });
      const { service } = build({ marriage });
      const { services } = await service.summary(SUPERADMIN, WEEK, NOW);

      expect(services.marriage).toEqual({
        total: 40,
        pending: 3,
        received: 5,
        previous: 2,
        // A draft was never sent, so it is neither waiting nor decided.
        outcomes: { awaiting: 2, inProgress: 1, approved: 1, other: 1, rejected: 0 },
        series: [2, 0, 2, 0, 0, 0, 1],
      });
    });

    it('counts members from the day they applied, leaving out unfinished accounts', async () => {
      const members = fakeRepo();
      const { service } = build({ members });
      await service.summary(SUPERADMIN, WEEK, NOW);

      const asked = members.sql.join('\n');
      expect(asked).toContain('e.registered_at IS NOT NULL');
      expect(asked).toContain('e.registered_at >= :start');
      expect(asked).not.toContain('e.created_at');
    });

    it('leaves out the entries RMC wrote itself when counting member questions', async () => {
      const dawahQuestions = fakeRepo();
      const { service } = build({ dawahQuestions });
      await service.summary(SUPERADMIN, WEEK, NOW);
      expect(dawahQuestions.sql.join('\n')).toContain(`e.origin = 'member'`);
    });

    it('reads a funeral request as done only at the last step the admins defined', async () => {
      const funeral = fakeRepo({
        one: { total: '4', received: '4', previous: '0' },
        many: [
          { bucket: '2026-12-17', status: 'reported', count: '2' },
          { bucket: '2026-12-19', status: 'washing', count: '1' },
          { bucket: '2026-12-20', status: 'buried', count: '1' },
        ],
      });
      const { service } = build({ funeral });
      const { services } = await service.summary(SUPERADMIN, WEEK, NOW);
      expect(services.funeral?.outcomes).toMatchObject({ awaiting: 3, approved: 1 });
    });

    it('buckets days in Rwanda time', async () => {
      const hajj = fakeRepo();
      const { service } = build({ hajj });
      await service.summary(SUPERADMIN, WEEK, NOW);
      expect(hajj.sql.join('\n')).toContain(`AT TIME ZONE 'Africa/Kigali'`);
    });

    it('reports money that actually arrived, in the platform currency', async () => {
      const donations = fakeRepo({
        one: {
          received: '150000.00',
          previousReceived: '90000.00',
          count: '6',
          previousCount: '4',
          pendingCount: '2',
          failedCount: '1',
          total: '2400000.00',
        },
        many: [{ bucket: '2026-12-21', received: '150000.00' }],
      });
      const { service } = build({ donations });
      const summary = await service.summary(SUPERADMIN, WEEK, NOW);

      expect(summary.donations).toEqual({
        currency: 'RWF',
        received: 150000,
        previousReceived: 90000,
        count: 6,
        previousCount: 4,
        pendingCount: 2,
        failedCount: 1,
        total: 2400000,
        series: [0, 0, 0, 0, 0, 150000, 0],
      });
      expect(donations.sql.join('\n')).toContain(`d.status = 'completed'`);
    });

    it('leaves test payments out of the money, as the Finance page does', async () => {
      const donations = fakeRepo();
      const { service } = build({ donations });
      await service.summary(SUPERADMIN, WEEK, NOW);

      // Both queries behind the figures: the totals and the per-day series.
      expect(donations.createQueryBuilder).toHaveBeenCalledTimes(2);
      expect(donations.sql.filter((sql) => sql === realDonationSql('d'))).toHaveLength(2);
    });

    it('counts only people still subscribed', async () => {
      const subscribers = fakeRepo({ one: { total: '80', received: '4', previous: '9' } });
      const { service } = build({ subscribers });
      const summary = await service.summary(SUPERADMIN, WEEK, NOW);
      expect(summary.directory.subscribers).toEqual({ total: 80, added: 4, previous: 9 });
      expect(subscribers.sql).toContain('e.is_active = true');
    });

    it('keeps the rest of the page when one service cannot be read', async () => {
      const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const tenders = fakeRepo();
      tenders.createQueryBuilder.mockImplementation(() => {
        throw new Error('relation does not exist');
      });
      const { service } = build({ tenders });
      const summary = await service.summary(SUPERADMIN, WEEK, NOW);

      expect(summary.services.tenders).toBeUndefined();
      expect(summary.services.marriage).toBeDefined();
      expect(logged).toHaveBeenCalledWith(expect.stringContaining('tenders'));
      logged.mockRestore();
    });
  });

  describe('live', () => {
    it("reports today's arrivals per service, for the day it is in Rwanda", async () => {
      const jobs = fakeRepo({ one: { today: '3', latest: new Date('2026-12-22T12:40:00Z') } });
      const { service } = build({ jobs });
      // 22:30 UTC is already the 23rd in Kigali.
      const live = await service.live(SUPERADMIN, new Date('2026-12-22T22:30:00Z'));

      expect(live.today).toBe('2026-12-23');
      expect(live.services.jobs).toEqual({ today: 3, latestAt: '2026-12-22T12:40:00.000Z' });
      expect(live.donations).toEqual({ receivedToday: 0, countToday: 0, awaitingPayment: 0 });
    });

    it("leaves test payments out of today's money", async () => {
      const donations = fakeRepo();
      const { service } = build({ donations });
      await service.live(SUPERADMIN, NOW);

      expect(donations.sql).toContain(realDonationSql('d'));
    });

    it('withholds what the caller cannot open', async () => {
      const { service } = build();
      const live = await service.live(
        { role: 'operator', permissions: [Permission.HAJJ_VIEW] },
        NOW,
      );
      expect(Object.keys(live.services)).toEqual(['hajj']);
      expect(live.donations).toBeUndefined();
      expect(live.inbox).toBeUndefined();
      expect(live.users).toBeUndefined();
    });
  });

  describe('recentActivity', () => {
    it('merges every visible section newest first and keeps only the latest', async () => {
      const marriage = fakeRepo({
        rows: [
          {
            id: 'm1',
            groomName: 'Ali',
            brideName: 'Amina',
            applicationNumber: 'RMC-MAR-1',
            status: 'submitted',
            createdAt: new Date('2026-12-22T09:00:00Z'),
          },
        ],
      });
      const jobs = fakeRepo({
        rows: [
          {
            id: 'j1',
            fullNames: 'Jean Bosco',
            positionAppliedFor: 'Accountant',
            status: 'accepted',
            createdAt: new Date('2026-12-22T11:00:00Z'),
          },
          {
            id: 'j0',
            fullNames: 'Old Applicant',
            positionAppliedFor: 'Driver',
            status: 'rejected',
            createdAt: new Date('2026-12-01T08:00:00Z'),
          },
        ],
      });
      const { service } = build({ marriage, jobs });
      const feed = await service.recentActivity(SUPERADMIN, 2);

      expect(feed.map((item) => item.id)).toEqual(['j1', 'm1']);
      expect(feed[0]).toMatchObject({
        section: 'jobs',
        title: 'Jean Bosco',
        detail: 'Accountant',
        outcome: 'approved',
      });
      expect(feed[1]).toMatchObject({
        section: 'marriage',
        title: 'Ali & Amina',
        detail: 'RMC-MAR-1',
        outcome: 'awaiting',
      });
    });

    it('never names a donor who asked to stay anonymous', async () => {
      const donations = fakeRepo({
        rows: [
          {
            id: 'd1',
            donorName: 'Private Person',
            isAnonymous: true,
            amount: '25000.00',
            currency: 'RWF',
            status: 'completed',
            donatedAt: new Date('2026-12-22T10:00:00Z'),
          },
        ],
      });
      const { service } = build({ donations });
      const [item] = await service.recentActivity(
        { role: 'operator', permissions: [Permission.DONATIONS_VIEW] },
        5,
      );
      // No name at all: the dashboard words it in the reader's own language.
      expect(item.title).toBe('');
      expect(JSON.stringify(item)).not.toContain('Private Person');
      expect(item.detail).toBe('25,000 RWF');
    });

    it('lists only donations that were paid, not attempts still waiting or failed', async () => {
      const donations = fakeRepo({ rows: [] });
      const { service } = build({ donations });
      await service.recentActivity(
        { role: 'operator', permissions: [Permission.DONATIONS_VIEW] },
        5,
      );
      expect(donations.find).toHaveBeenCalledWith(
        expect.objectContaining({ where: { status: 'completed' } }),
      );
    });

    it('shows nothing from sections the caller cannot open', async () => {
      const { service, repos } = build();
      await service.recentActivity({
        role: 'operator',
        permissions: [Permission.JOB_APPLICATIONS_VIEW],
      });
      expect(repos.jobs.find).toHaveBeenCalled();
      expect(repos.marriage.find).not.toHaveBeenCalled();
      expect(repos.donations.find).not.toHaveBeenCalled();
      expect(repos.inbox.find).not.toHaveBeenCalled();
    });
  });
});
