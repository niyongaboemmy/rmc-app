import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { FindOperator, IsNull, Not } from 'typeorm';

import { AdminOverviewService, PENDING_SECTIONS } from './admin-overview.service';
import { Permission } from '../common/types/permissions.enum';
import { DawahQuestion } from '../dawah/entities/dawah-question.entity';
import { FuneralService } from '../funeral/funeral.service';
import { GoodConductRequest } from '../good-conduct/entities/good-conduct-request.entity';
import { HajjApplication } from '../hajj/entities/hajj-application.entity';
import { JobApplication } from '../job-applications/entities/job-application.entity';
import { MarriageApplication } from '../marriage/entities/marriage-application.entity';
import { MemberProfile } from '../members/entities/member-profile.entity';
import { ScholarshipApplication } from '../scholarship/entities/scholarship-application.entity';
import { TenderApplication } from '../tenders/entities/tender-application.entity';

type Repo = { count: jest.Mock };

/** The statuses an `In([...])` condition was built with. */
const statusesOf = (repo: Repo): string[] => {
  const where = repo.count.mock.calls[0][0].where as { status: FindOperator<string> };
  return [...(where.status.value as unknown as string[])].sort();
};

describe('AdminOverviewService', () => {
  let service: AdminOverviewService;
  let repos: Record<string, Repo>;
  let funeral: { getStats: jest.Mock };

  beforeEach(async () => {
    const repo = (n: number): Repo => ({ count: jest.fn().mockResolvedValue(n) });
    repos = {
      members: repo(3),
      marriage: repo(2),
      goodConduct: repo(4),
      tenders: repo(5),
      scholarships: repo(6),
      jobs: repo(7),
      hajj: repo(1),
      questions: repo(9),
    };
    funeral = { getStats: jest.fn().mockResolvedValue({ total: 10, pending: 8, completed: 2 }) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        AdminOverviewService,
        { provide: getRepositoryToken(MemberProfile), useValue: repos.members },
        { provide: getRepositoryToken(MarriageApplication), useValue: repos.marriage },
        { provide: getRepositoryToken(GoodConductRequest), useValue: repos.goodConduct },
        { provide: getRepositoryToken(TenderApplication), useValue: repos.tenders },
        { provide: getRepositoryToken(ScholarshipApplication), useValue: repos.scholarships },
        { provide: getRepositoryToken(JobApplication), useValue: repos.jobs },
        { provide: getRepositoryToken(HajjApplication), useValue: repos.hajj },
        { provide: getRepositoryToken(DawahQuestion), useValue: repos.questions },
        { provide: FuneralService, useValue: funeral },
      ],
    }).compile();
    service = moduleRef.get(AdminOverviewService);
  });

  it('gives a superadmin every section', async () => {
    const counts = await service.pendingCounts({ role: 'superadmin', permissions: [] });
    expect(counts).toEqual({
      members: 3,
      marriage: 2,
      goodConduct: 4,
      tenders: 5,
      scholarships: 6,
      jobs: 7,
      hajj: 1,
      funeral: 8,
      dawahQuestions: 9,
    });
    expect(Object.keys(counts).sort()).toEqual([...PENDING_SECTIONS].sort());
  });

  it('treats the wildcard permission like the permissions guard does', async () => {
    const counts = await service.pendingCounts({ role: 'admin', permissions: ['*'] });
    expect(Object.keys(counts)).toHaveLength(PENDING_SECTIONS.length);
  });

  it('answers only for sections the caller can open, and does not query the rest', async () => {
    const counts = await service.pendingCounts({
      role: 'marriage_officer',
      permissions: [Permission.MARRIAGE_VIEW],
    });
    // Absent, not zero: the size of a queue is itself information.
    expect(counts).toEqual({ marriage: 2 });
    expect(repos.members.count).not.toHaveBeenCalled();
    expect(repos.tenders.count).not.toHaveBeenCalled();
    expect(funeral.getStats).not.toHaveBeenCalled();
  });

  it('gives a caller with no admin permission nothing at all', async () => {
    expect(await service.pendingCounts({ role: 'member', permissions: [] })).toEqual({});
    expect(await service.pendingCounts({})).toEqual({});
  });

  it('counts only applications where the next move is staff’s', async () => {
    await service.pendingCounts({ role: 'superadmin' });
    for (const key of ['marriage', 'goodConduct', 'tenders', 'scholarships', 'jobs', 'hajj']) {
      // Not drafts, not "more information requested", not anything decided.
      expect(statusesOf(repos[key])).toEqual(['submitted', 'under_review']);
    }
    expect(repos.questions.count).toHaveBeenCalledWith({ where: { status: 'pending' } });
  });

  it('does not count accounts that never finished registering as pending members', async () => {
    await service.pendingCounts({ role: 'superadmin' });
    expect(repos.members.count).toHaveBeenCalledWith({
      where: { registeredAt: Not(IsNull()), approvalStatus: 'pending' },
    });
  });

  it('keeps the other tags when one section cannot be counted', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    repos.tenders.count.mockRejectedValue(new Error('relation does not exist'));
    const counts = await service.pendingCounts({ role: 'superadmin' });
    expect(counts.tenders).toBeUndefined();
    expect(counts.members).toBe(3);
    expect(counts.funeral).toBe(8);
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('tenders'));
    logged.mockRestore();
  });
});
