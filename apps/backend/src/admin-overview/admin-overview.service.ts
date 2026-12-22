import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, Repository } from 'typeorm';

import { Permission } from '../common/types/permissions.enum';
import { DawahQuestion } from '../dawah/entities/dawah-question.entity';
import { FuneralService } from '../funeral/funeral.service';
import {
  GoodConductRequest,
  GoodConductStatus,
} from '../good-conduct/entities/good-conduct-request.entity';
import { HajjApplication, HajjApplicationStatus } from '../hajj/entities/hajj-application.entity';
import {
  JobApplication,
  JobApplicationStatus,
} from '../job-applications/entities/job-application.entity';
import {
  MarriageApplication,
  MarriageApplicationStatus,
} from '../marriage/entities/marriage-application.entity';
import { ApprovalStatus, MemberProfile } from '../members/entities/member-profile.entity';
import {
  ScholarshipApplication,
  ScholarshipApplicationStatus,
} from '../scholarship/entities/scholarship-application.entity';
import {
  TenderApplication,
  TenderApplicationStatus,
} from '../tenders/entities/tender-application.entity';

/** The sections of the admin panel that can have work waiting on staff. */
export const PENDING_SECTIONS = [
  'members',
  'marriage',
  'goodConduct',
  'tenders',
  'scholarships',
  'jobs',
  'hajj',
  'funeral',
  'dawahQuestions',
] as const;
export type PendingSection = (typeof PENDING_SECTIONS)[number];

/** A section is absent — not zero — when the caller may not open it. */
export type PendingCounts = Partial<Record<PendingSection, number>>;

/** Who is asking, as the JWT strategy hands it back. */
export interface OverviewCaller {
  role?: string;
  permissions?: string[];
}

/**
 * What is waiting for staff, section by section — the numbers behind the tags
 * in the admin sidebar and the dashboard's "pending" list.
 *
 * "Pending" means the next move is ours: an application that has been
 * submitted, or opened for review, and not yet decided. It deliberately leaves
 * out anything waiting on the applicant (more information requested, a draft
 * never sent), because a tag that never clears stops being read.
 *
 * It only reads other modules' tables and owns no schema, like FinanceModule.
 */
@Injectable()
export class AdminOverviewService {
  private readonly logger = new Logger(AdminOverviewService.name);

  constructor(
    @InjectRepository(MemberProfile) private readonly members: Repository<MemberProfile>,
    @InjectRepository(MarriageApplication)
    private readonly marriages: Repository<MarriageApplication>,
    @InjectRepository(GoodConductRequest)
    private readonly goodConduct: Repository<GoodConductRequest>,
    @InjectRepository(TenderApplication) private readonly tenders: Repository<TenderApplication>,
    @InjectRepository(ScholarshipApplication)
    private readonly scholarships: Repository<ScholarshipApplication>,
    @InjectRepository(JobApplication) private readonly jobs: Repository<JobApplication>,
    @InjectRepository(HajjApplication) private readonly hajj: Repository<HajjApplication>,
    @InjectRepository(DawahQuestion) private readonly questions: Repository<DawahQuestion>,
    private readonly funeral: FuneralService,
  ) {}

  /**
   * Each section, the permission that opens its page, and how its queue is
   * counted. The permission is the one the section's own list endpoint asks
   * for, so nobody learns the size of a queue they cannot see.
   */
  private readonly sections: Record<
    PendingSection,
    { permission: Permission; count: () => Promise<number> }
  > = {
    members: {
      permission: Permission.MEMBERS_VIEW,
      // Same rule as the Members page: an account that never finished
      // registering is not an application waiting for approval.
      count: () =>
        this.members.count({
          where: { registeredAt: Not(IsNull()), approvalStatus: ApprovalStatus.PENDING },
        }),
    },
    marriage: {
      permission: Permission.MARRIAGE_VIEW,
      count: () =>
        this.marriages.count({
          where: {
            status: In([
              MarriageApplicationStatus.SUBMITTED,
              MarriageApplicationStatus.UNDER_REVIEW,
            ]),
          },
        }),
    },
    goodConduct: {
      permission: Permission.GOOD_CONDUCT_VIEW,
      count: () =>
        this.goodConduct.count({
          where: { status: In([GoodConductStatus.SUBMITTED, GoodConductStatus.UNDER_REVIEW]) },
        }),
    },
    tenders: {
      permission: Permission.TENDER_VIEW,
      count: () =>
        this.tenders.count({
          where: {
            status: In([TenderApplicationStatus.SUBMITTED, TenderApplicationStatus.UNDER_REVIEW]),
          },
        }),
    },
    scholarships: {
      permission: Permission.SCHOLARSHIP_VIEW,
      count: () =>
        this.scholarships.count({
          where: {
            status: In([
              ScholarshipApplicationStatus.SUBMITTED,
              ScholarshipApplicationStatus.UNDER_REVIEW,
            ]),
          },
        }),
    },
    jobs: {
      permission: Permission.JOB_APPLICATIONS_VIEW,
      count: () =>
        this.jobs.count({
          where: {
            status: In([JobApplicationStatus.SUBMITTED, JobApplicationStatus.UNDER_REVIEW]),
          },
        }),
    },
    hajj: {
      permission: Permission.HAJJ_VIEW,
      count: () =>
        this.hajj.count({
          where: {
            status: In([HajjApplicationStatus.SUBMITTED, HajjApplicationStatus.UNDER_REVIEW]),
          },
        }),
    },
    funeral: {
      permission: Permission.FUNERAL_VIEW,
      // A funeral request moves through admin-defined steps rather than fixed
      // statuses; "not yet at the last step" is the funeral module's own
      // definition of pending, so it is asked rather than re-derived here.
      count: async () => (await this.funeral.getStats()).pending,
    },
    dawahQuestions: {
      permission: Permission.DISCUSSIONS_VERIFY,
      // Member questions awaiting an answer — the Dawah submissions queue.
      count: () => this.questions.count({ where: { status: 'pending' } }),
    },
  };

  /** Whether the caller holds a permission, with the same bypasses PermissionsGuard grants. */
  can(caller: OverviewCaller, permission: Permission): boolean {
    if (caller.role === 'superadmin') return true;
    const held = caller.permissions ?? [];
    return held.includes('*') || held.includes(permission);
  }

  /** The sections this caller can open — everything else is left out of every answer. */
  visibleSections(caller: OverviewCaller): PendingSection[] {
    return PENDING_SECTIONS.filter((key) => this.can(caller, this.sections[key].permission));
  }

  async pendingCounts(caller: OverviewCaller): Promise<PendingCounts> {
    const visible = this.visibleSections(caller);
    const results = await Promise.allSettled(visible.map((key) => this.sections[key].count()));

    const counts: PendingCounts = {};
    results.forEach((result, i) => {
      const key = visible[i];
      if (result.status === 'fulfilled') {
        counts[key] = result.value;
      } else {
        // One section's query failing must not blank every other tag; the
        // section is left out, which the panel shows as "no tag".
        this.logger.error(`[Overview] Could not count pending ${key}: ${result.reason}`);
      }
    });
    return counts;
  }
}
