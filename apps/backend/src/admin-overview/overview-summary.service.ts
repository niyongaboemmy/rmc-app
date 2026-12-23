import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, ObjectLiteral, Repository } from 'typeorm';

import {
  AdminOverviewService,
  OverviewCaller,
  PENDING_SECTIONS,
  PendingSection,
} from './admin-overview.service';
import {
  alignSeries,
  boundsOf,
  Bucket,
  OverviewRange,
  RangeBounds,
  resolveOverviewRange,
} from './overview-range';
import { Permission } from '../common/types/permissions.enum';
import { PLATFORM_TIME_ZONE, startOfDay, today } from '../common/utils/date-range';
import { ContactMessage } from '../contact-messages/entities/contact-message.entity';
import { DawahQuestion } from '../dawah/entities/dawah-question.entity';
import { Donation, DonationStatus } from '../donations/entities/donation.entity';
import { FuneralRequest } from '../funeral/entities/funeral-request.entity';
import { FuneralService } from '../funeral/funeral.service';
import { GoodConductRequest } from '../good-conduct/entities/good-conduct-request.entity';
import { HajjApplication } from '../hajj/entities/hajj-application.entity';
import { JobApplication } from '../job-applications/entities/job-application.entity';
import { MarriageApplication } from '../marriage/entities/marriage-application.entity';
import { MemberProfile } from '../members/entities/member-profile.entity';
import { Mosque } from '../mosques/entities/mosque.entity';
import { realDonationSql } from '../payments/real-payments';
import { ScholarshipApplication } from '../scholarship/entities/scholarship-application.entity';
import { School } from '../schools/entities/school.entity';
import { Subscriber } from '../subscribers/entities/subscriber.entity';
import { TenderApplication } from '../tenders/entities/tender-application.entity';
import { User } from '../users/entities/user.entity';

/**
 * Where a request stands, reduced to the five answers that mean the same thing
 * in every service. Each service has its own status words (a tender is
 * "awarded", a job "accepted", a question "published"); a chart that compares
 * services needs one vocabulary.
 */
export const OUTCOME_KEYS = ['awaiting', 'inProgress', 'approved', 'other', 'rejected'] as const;
export type OutcomeKey = (typeof OUTCOME_KEYS)[number];
export type Outcomes = Record<OutcomeKey, number>;

/** One service's requests over the range. */
export interface ServiceSummary {
  /** Every request ever received. */
  total: number;
  /** Waiting on staff right now. Null when it could not be counted. */
  pending: number | null;
  /** Received in the range, and in the period of equal length before it. */
  received: number;
  previous: number;
  /** Where the requests received in the range stand today. */
  outcomes: Outcomes;
  /** Received per bucket, aligned with `range.buckets`. */
  series: number[];
}

export interface DonationsSummary {
  currency: string;
  /** Money that actually arrived (completed donations) in the range / before it. */
  received: number;
  previousReceived: number;
  count: number;
  previousCount: number;
  /** Started in the range and still unpaid, or failed. */
  pendingCount: number;
  failedCount: number;
  /** Received over all time. */
  total: number;
  series: number[];
}

export interface InboxSummary {
  total: number;
  unread: number;
  received: number;
  previous: number;
  series: number[];
}

/** A register that grows rather than a queue that is worked. */
export interface DirectoryEntry {
  total: number;
  added: number;
  previous: number;
}

export type DirectoryKey = 'users' | 'mosques' | 'schools' | 'subscribers';

export interface OverviewSummary {
  range: OverviewRange;
  generatedAt: string;
  /** Absent — not zero — for a section the caller may not open. */
  services: Partial<Record<PendingSection, ServiceSummary>>;
  donations?: DonationsSummary;
  inbox?: InboxSummary;
  directory: Partial<Record<DirectoryKey, DirectoryEntry>>;
}

export type ActivitySection = PendingSection | 'donations' | 'inbox';

/** One thing that happened, for the dashboard's feed. */
export interface ActivityItem {
  section: ActivitySection;
  id: string;
  /** Who or what: the applicant, the company, the donor. */
  title: string;
  /** A second line: the reference number, the position, the amount. */
  detail: string | null;
  status: string;
  outcome: OutcomeKey;
  at: string;
}

export interface OverviewLive {
  at: string;
  /** The calendar day in Rwanda the "today" figures are counted for. */
  today: string;
  services: Partial<Record<PendingSection, { today: number; latestAt: string | null }>>;
  donations?: { receivedToday: number; countToday: number; awaitingPayment: number };
  inbox?: { today: number; unread: number };
  users?: { signedInToday: number; joinedToday: number };
  activity: ActivityItem[];
}

interface ServiceSource {
  repo: Repository<ObjectLiteral>;
  /** Column holding when the request reached RMC. */
  date: string;
  /** Column holding where the request stands. */
  status: string;
  /** Rows that are not requests at all, as SQL on alias `e`. */
  where?: string;
  /** Raw status → outcome. Anything unlisted counts as `other`. */
  outcomes: Record<string, OutcomeKey>;
}

/** Donations are reported in the currency the platform collects in. */
const DONATION_CURRENCY = 'RWF';

const SQL_UNIT: Record<Bucket, string> = { day: 'day', week: 'week', month: 'month' };

/** The bucket a timestamp falls in, as the same `YYYY-MM-DD` key the range lists. */
function bucketSql(column: string, bucket: Bucket): string {
  return `TO_CHAR(DATE_TRUNC('${SQL_UNIT[bucket]}', ${column} AT TIME ZONE '${PLATFORM_TIME_ZONE}'), 'YYYY-MM-DD')`;
}

const emptyOutcomes = (): Outcomes => ({
  awaiting: 0,
  inProgress: 0,
  approved: 0,
  other: 0,
  rejected: 0,
});

const iso = (value: Date | string | null | undefined): string | null =>
  value ? new Date(value).toISOString() : null;

/**
 * The figures behind the admin dashboard: what each service received over a
 * period, where those requests stand, the money that came in, and what is
 * happening today.
 *
 * Like the pending counts it sits beside, it only reads other modules' tables,
 * and answers only for what the caller can open — a section they cannot see is
 * left out entirely, since the size of a queue is itself information.
 *
 * "Received in the range" is counted the way each section's own list counts it
 * (same date column, same rows), so a card on the dashboard and the page it
 * opens show the same number.
 */
@Injectable()
export class OverviewSummaryService {
  private readonly logger = new Logger(OverviewSummaryService.name);

  constructor(
    private readonly overview: AdminOverviewService,
    private readonly funeral: FuneralService,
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
    @InjectRepository(FuneralRequest) private readonly funerals: Repository<FuneralRequest>,
    @InjectRepository(DawahQuestion) private readonly questions: Repository<DawahQuestion>,
    @InjectRepository(Donation) private readonly donations: Repository<Donation>,
    @InjectRepository(ContactMessage) private readonly messages: Repository<ContactMessage>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Mosque) private readonly mosques: Repository<Mosque>,
    @InjectRepository(School) private readonly schools: Repository<School>,
    @InjectRepository(Subscriber) private readonly subscribers: Repository<Subscriber>,
  ) {}

  /**
   * How each service's requests are read. The status words on the right are
   * the same reading the pending tags use: `awaiting` is exactly "the next move
   * is staff's".
   */
  private get sources(): Record<PendingSection, ServiceSource> {
    const repo = (r: Repository<any>) => r as Repository<ObjectLiteral>;
    return {
      members: {
        repo: repo(this.members),
        // When the application was submitted — an account that never finished
        // registering is not an application (the Members page's own rule).
        date: 'registered_at',
        status: 'approval_status',
        where: 'e.registered_at IS NOT NULL',
        outcomes: { pending: 'awaiting', approved: 'approved', rejected: 'rejected' },
      },
      marriage: {
        repo: repo(this.marriages),
        date: 'created_at',
        status: 'status',
        outcomes: {
          submitted: 'awaiting',
          under_review: 'awaiting',
          amendments_requested: 'inProgress',
          approved: 'approved',
          completed: 'approved',
          rejected: 'rejected',
        },
      },
      goodConduct: {
        repo: repo(this.goodConduct),
        date: 'created_at',
        status: 'status',
        outcomes: {
          submitted: 'awaiting',
          under_review: 'awaiting',
          more_info_requested: 'inProgress',
          approved: 'approved',
          rejected: 'rejected',
        },
      },
      tenders: {
        repo: repo(this.tenders),
        date: 'created_at',
        status: 'status',
        outcomes: {
          submitted: 'awaiting',
          under_review: 'awaiting',
          more_info_requested: 'inProgress',
          shortlisted: 'inProgress',
          awarded: 'approved',
          rejected: 'rejected',
        },
      },
      scholarships: {
        repo: repo(this.scholarships),
        date: 'created_at',
        status: 'status',
        outcomes: {
          submitted: 'awaiting',
          under_review: 'awaiting',
          approved: 'approved',
          confirmed: 'approved',
          rejected: 'rejected',
        },
      },
      jobs: {
        repo: repo(this.jobs),
        date: 'created_at',
        status: 'status',
        outcomes: {
          submitted: 'awaiting',
          under_review: 'awaiting',
          more_info_requested: 'inProgress',
          shortlisted: 'inProgress',
          accepted: 'approved',
          rejected: 'rejected',
        },
      },
      hajj: {
        repo: repo(this.hajj),
        date: 'created_at',
        status: 'status',
        outcomes: {
          submitted: 'awaiting',
          under_review: 'awaiting',
          more_info_requested: 'inProgress',
          approved: 'approved',
          rejected: 'rejected',
        },
      },
      funeral: {
        repo: repo(this.funerals),
        date: 'created_at',
        status: 'stage',
        // Steps are admin-defined, so there is no fixed list: see `outcomeReader`.
        outcomes: {},
      },
      dawahQuestions: {
        repo: repo(this.questions),
        date: 'created_at',
        status: 'status',
        // Entries RMC authored itself were never requests from anyone.
        where: `e.origin = 'member'`,
        outcomes: { pending: 'awaiting', published: 'approved', rejected: 'rejected' },
      },
    };
  }

  /**
   * How to read one service's raw status as an outcome.
   *
   * A funeral request moves through steps an admin defines, so its reading is
   * asked of the funeral module: at the last step it is done, anywhere before it
   * is still ours to move — the same definition its pending tag uses.
   */
  private async outcomeReader(key: PendingSection): Promise<(status: string) => OutcomeKey> {
    if (key === 'funeral') {
      const { terminalKey } = await this.funeral.getStats();
      return (stage) => (terminalKey && stage === terminalKey ? 'approved' : 'awaiting');
    }
    const map = this.sources[key].outcomes;
    return (status) => map[status] ?? 'other';
  }

  // ── Summary over a range ──────────────────────────────────────────────────

  async summary(
    caller: OverviewCaller,
    query: { from?: string; to?: string },
    now: Date = new Date(),
  ): Promise<OverviewSummary> {
    const range = resolveOverviewRange(query, now);
    const bounds = boundsOf(range);
    const visible = this.overview.visibleSections(caller);
    const can = (permission: Permission) => this.overview.can(caller, permission);

    const [pending, services, donations, inbox, users, mosques, schools, subscribers] =
      await Promise.all([
        this.overview.pendingCounts(caller),
        Promise.all(
          visible.map((key) => this.guarded(key, () => this.serviceSummary(key, range, bounds))),
        ),
        can(Permission.DONATIONS_VIEW)
          ? this.guarded('donations', () => this.donationsSummary(range, bounds))
          : undefined,
        can(Permission.CONTACT_MESSAGES_VIEW)
          ? this.guarded('inbox', () => this.inboxSummary(range, bounds))
          : undefined,
        can(Permission.USERS_VIEW)
          ? this.guarded('users', () => this.directoryEntry(this.users, bounds))
          : undefined,
        can(Permission.MOSQUES_VIEW)
          ? this.guarded('mosques', () => this.directoryEntry(this.mosques, bounds))
          : undefined,
        can(Permission.SCHOOLS_VIEW)
          ? this.guarded('schools', () => this.directoryEntry(this.schools, bounds))
          : undefined,
        can(Permission.SUBSCRIBERS_VIEW)
          ? this.guarded('subscribers', () =>
              // Someone who unsubscribed is no longer a subscriber.
              this.directoryEntry(this.subscribers, bounds, 'e.is_active = true'),
            )
          : undefined,
      ]);

    const out: OverviewSummary = {
      range,
      generatedAt: now.toISOString(),
      services: {},
      directory: {},
    };
    visible.forEach((key, i) => {
      const service = services[i];
      if (service) out.services[key] = { ...service, pending: pending[key] ?? null };
    });
    if (donations) out.donations = donations;
    if (inbox) out.inbox = inbox;
    if (users) out.directory.users = users;
    if (mosques) out.directory.mosques = mosques;
    if (schools) out.directory.schools = schools;
    if (subscribers) out.directory.subscribers = subscribers;
    return out;
  }

  /**
   * One block failing must not blank the page: it is left out, which the
   * dashboard shows as that card missing rather than every card empty.
   */
  private async guarded<T>(label: string, read: () => Promise<T>): Promise<T | undefined> {
    try {
      return await read();
    } catch (err) {
      this.logger.error(`[Overview] Could not summarise ${label}: ${(err as Error).message}`);
      return undefined;
    }
  }

  private windowParams(bounds: RangeBounds) {
    return {
      start: bounds.start.toISOString(),
      end: bounds.end.toISOString(),
      previousStart: bounds.previousStart.toISOString(),
    };
  }

  /** All-time, in-range and previous-range counts of a table, in one pass. */
  private async countWindows(
    repo: Repository<ObjectLiteral>,
    date: string,
    bounds: RangeBounds,
    where?: string,
  ): Promise<{ total: number; received: number; previous: number }> {
    const qb = repo
      .createQueryBuilder('e')
      .select('COUNT(*)', 'total')
      .addSelect(`COUNT(*) FILTER (WHERE e.${date} >= :start AND e.${date} < :end)`, 'received')
      .addSelect(
        `COUNT(*) FILTER (WHERE e.${date} >= :previousStart AND e.${date} < :start)`,
        'previous',
      )
      .setParameters(this.windowParams(bounds));
    if (where) qb.where(where);
    const row = await qb.getRawOne<{ total: string; received: string; previous: string }>();
    return {
      total: Number(row?.total ?? 0),
      received: Number(row?.received ?? 0),
      previous: Number(row?.previous ?? 0),
    };
  }

  private async serviceSummary(
    key: PendingSection,
    range: OverviewRange,
    bounds: RangeBounds,
  ): Promise<Omit<ServiceSummary, 'pending'>> {
    const source = this.sources[key];
    const bucket = bucketSql(`e.${source.date}`, range.bucket);

    const rowsQb = source.repo
      .createQueryBuilder('e')
      .select(bucket, 'bucket')
      .addSelect(`e.${source.status}`, 'status')
      .addSelect('COUNT(*)', 'count')
      .where(`e.${source.date} >= :start AND e.${source.date} < :end`, {
        start: bounds.start.toISOString(),
        end: bounds.end.toISOString(),
      })
      .groupBy(bucket)
      .addGroupBy(`e.${source.status}`);
    if (source.where) rowsQb.andWhere(source.where);

    const [windows, rows, outcomeOf] = await Promise.all([
      this.countWindows(source.repo, source.date, bounds, source.where),
      rowsQb.getRawMany<{ bucket: string; status: string; count: string }>(),
      this.outcomeReader(key),
    ]);

    const perBucket = new Map<string, number>();
    const outcomes = emptyOutcomes();
    for (const row of rows) {
      const count = Number(row.count);
      perBucket.set(row.bucket, (perBucket.get(row.bucket) ?? 0) + count);
      outcomes[outcomeOf(row.status)] += count;
    }

    return {
      total: windows.total,
      received: windows.received,
      previous: windows.previous,
      outcomes,
      series: alignSeries(range, perBucket),
    };
  }

  private async donationsSummary(
    range: OverviewRange,
    bounds: RangeBounds,
  ): Promise<DonationsSummary> {
    const inRange = 'd.donated_at >= :start AND d.donated_at < :end';
    const before = 'd.donated_at >= :previousStart AND d.donated_at < :start';
    const paid = `d.status = 'completed'`;
    // Test payments are not money: the same rule as the Finance page.
    const real = realDonationSql('d');
    const bucket = bucketSql('d.donated_at', range.bucket);

    const [totals, rows] = await Promise.all([
      this.donations
        .createQueryBuilder('d')
        .select(`COALESCE(SUM(d.amount) FILTER (WHERE ${paid} AND ${inRange}), 0)`, 'received')
        .addSelect(
          `COALESCE(SUM(d.amount) FILTER (WHERE ${paid} AND ${before}), 0)`,
          'previousReceived',
        )
        .addSelect(`COUNT(*) FILTER (WHERE ${paid} AND ${inRange})`, 'count')
        .addSelect(`COUNT(*) FILTER (WHERE ${paid} AND ${before})`, 'previousCount')
        .addSelect(`COUNT(*) FILTER (WHERE d.status = 'pending' AND ${inRange})`, 'pendingCount')
        .addSelect(`COUNT(*) FILTER (WHERE d.status = 'failed' AND ${inRange})`, 'failedCount')
        .addSelect(`COALESCE(SUM(d.amount) FILTER (WHERE ${paid}), 0)`, 'total')
        .where('d.currency = :currency', { currency: DONATION_CURRENCY })
        .andWhere(real)
        .setParameters(this.windowParams(bounds))
        .getRawOne<Record<string, string>>(),
      this.donations
        .createQueryBuilder('d')
        .select(bucket, 'bucket')
        .addSelect('COALESCE(SUM(d.amount), 0)', 'received')
        .where('d.currency = :currency', { currency: DONATION_CURRENCY })
        .andWhere(real)
        .andWhere(paid)
        .andWhere(inRange, {
          start: bounds.start.toISOString(),
          end: bounds.end.toISOString(),
        })
        .groupBy(bucket)
        .getRawMany<{ bucket: string; received: string }>(),
    ]);

    const num = (field: string) => Number(totals?.[field] ?? 0);
    return {
      currency: DONATION_CURRENCY,
      received: num('received'),
      previousReceived: num('previousReceived'),
      count: num('count'),
      previousCount: num('previousCount'),
      pendingCount: num('pendingCount'),
      failedCount: num('failedCount'),
      total: num('total'),
      series: alignSeries(range, new Map(rows.map((r) => [r.bucket, Number(r.received)]))),
    };
  }

  private async inboxSummary(range: OverviewRange, bounds: RangeBounds): Promise<InboxSummary> {
    const repo = this.messages as unknown as Repository<ObjectLiteral>;
    const bucket = bucketSql('e.created_at', range.bucket);
    const [windows, unread, rows] = await Promise.all([
      this.countWindows(repo, 'created_at', bounds),
      this.messages.count({ where: { status: 'unread' as ContactMessage['status'] } }),
      repo
        .createQueryBuilder('e')
        .select(bucket, 'bucket')
        .addSelect('COUNT(*)', 'count')
        .where('e.created_at >= :start AND e.created_at < :end', {
          start: bounds.start.toISOString(),
          end: bounds.end.toISOString(),
        })
        .groupBy(bucket)
        .getRawMany<{ bucket: string; count: string }>(),
    ]);
    return {
      total: windows.total,
      unread,
      received: windows.received,
      previous: windows.previous,
      series: alignSeries(range, new Map(rows.map((r) => [r.bucket, Number(r.count)]))),
    };
  }

  private async directoryEntry(
    repo: Repository<any>,
    bounds: RangeBounds,
    where?: string,
  ): Promise<DirectoryEntry> {
    const windows = await this.countWindows(
      repo as Repository<ObjectLiteral>,
      'created_at',
      bounds,
      where,
    );
    return { total: windows.total, added: windows.received, previous: windows.previous };
  }

  // ── Today, and the feed ───────────────────────────────────────────────────

  /**
   * What the dashboard re-asks every few seconds: today's counts and the latest
   * arrivals. Deliberately narrow — the heavy range summary is not re-run.
   */
  async live(caller: OverviewCaller, now: Date = new Date()): Promise<OverviewLive> {
    const todayKey = today(now);
    const dayStart = startOfDay(todayKey).toISOString();
    const visible = this.overview.visibleSections(caller);
    const can = (permission: Permission) => this.overview.can(caller, permission);

    const [services, donations, inbox, users, activity] = await Promise.all([
      Promise.all(visible.map((key) => this.guarded(key, () => this.serviceToday(key, dayStart)))),
      can(Permission.DONATIONS_VIEW)
        ? this.guarded('donations', () => this.donationsToday(dayStart))
        : undefined,
      can(Permission.CONTACT_MESSAGES_VIEW)
        ? this.guarded('inbox', () => this.inboxToday(dayStart))
        : undefined,
      can(Permission.USERS_VIEW)
        ? this.guarded('users', () => this.usersToday(dayStart))
        : undefined,
      this.recentActivity(caller, 10),
    ]);

    const out: OverviewLive = { at: now.toISOString(), today: todayKey, services: {}, activity };
    visible.forEach((key, i) => {
      const service = services[i];
      if (service) out.services[key] = service;
    });
    if (donations) out.donations = donations;
    if (inbox) out.inbox = inbox;
    if (users) out.users = users;
    return out;
  }

  private async serviceToday(
    key: PendingSection,
    dayStart: string,
  ): Promise<{ today: number; latestAt: string | null }> {
    const source = this.sources[key];
    const qb = source.repo
      .createQueryBuilder('e')
      .select(`COUNT(*) FILTER (WHERE e.${source.date} >= :dayStart)`, 'today')
      .addSelect(`MAX(e.${source.date})`, 'latest')
      .setParameters({ dayStart });
    if (source.where) qb.where(source.where);
    const row = await qb.getRawOne<{ today: string; latest: Date | string | null }>();
    return { today: Number(row?.today ?? 0), latestAt: iso(row?.latest) };
  }

  private async donationsToday(dayStart: string) {
    const row = await this.donations
      .createQueryBuilder('d')
      .select(
        `COALESCE(SUM(d.amount) FILTER (WHERE d.status = 'completed' AND d.donated_at >= :dayStart), 0)`,
        'received',
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE d.status = 'completed' AND d.donated_at >= :dayStart)`,
        'count',
      )
      // Started today and not yet paid: a prompt is probably on someone's phone.
      .addSelect(
        `COUNT(*) FILTER (WHERE d.status = 'pending' AND d.donated_at >= :dayStart)`,
        'awaiting',
      )
      .where('d.currency = :currency', { currency: DONATION_CURRENCY })
      .andWhere(realDonationSql('d'))
      .setParameters({ dayStart })
      .getRawOne<{ received: string; count: string; awaiting: string }>();
    return {
      receivedToday: Number(row?.received ?? 0),
      countToday: Number(row?.count ?? 0),
      awaitingPayment: Number(row?.awaiting ?? 0),
    };
  }

  private async inboxToday(dayStart: string) {
    const row = await this.messages
      .createQueryBuilder('e')
      .select(`COUNT(*) FILTER (WHERE e.created_at >= :dayStart)`, 'today')
      .addSelect(`COUNT(*) FILTER (WHERE e.status = 'unread')`, 'unread')
      .setParameters({ dayStart })
      .getRawOne<{ today: string; unread: string }>();
    return { today: Number(row?.today ?? 0), unread: Number(row?.unread ?? 0) };
  }

  private async usersToday(dayStart: string) {
    const row = await this.users
      .createQueryBuilder('e')
      .select(`COUNT(*) FILTER (WHERE e.last_login_at >= :dayStart)`, 'signedIn')
      .addSelect(`COUNT(*) FILTER (WHERE e.created_at >= :dayStart)`, 'joined')
      .setParameters({ dayStart })
      .getRawOne<{ signedIn: string; joined: string }>();
    return { signedInToday: Number(row?.signedIn ?? 0), joinedToday: Number(row?.joined ?? 0) };
  }

  /** The latest arrivals across every section the caller can open, newest first. */
  async recentActivity(caller: OverviewCaller, limit = 10): Promise<ActivityItem[]> {
    const take = Math.min(Math.max(Math.trunc(limit) || 10, 1), 30);
    const visible = this.overview.visibleSections(caller);
    const can = (permission: Permission) => this.overview.can(caller, permission);

    const readers: Array<[string, () => Promise<ActivityItem[]>]> = visible.map((key) => [
      key,
      () => this.latestOf(key, take),
    ]);
    if (can(Permission.DONATIONS_VIEW))
      readers.push(['donations', () => this.latestDonations(take)]);
    if (can(Permission.CONTACT_MESSAGES_VIEW)) {
      readers.push(['inbox', () => this.latestMessages(take)]);
    }

    const lists = await Promise.all(readers.map(([label, read]) => this.guarded(label, read)));
    return lists
      .flatMap((list) => list ?? [])
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
      .slice(0, take);
  }

  private async latestOf(key: PendingSection, take: number): Promise<ActivityItem[]> {
    const outcomeOf = await this.outcomeReader(key);
    const item = (
      id: string,
      title: string,
      detail: string | null,
      status: string,
      at: Date | string | null,
    ): ActivityItem => ({
      section: key,
      id,
      title: title.trim() || '—',
      detail,
      status,
      outcome: outcomeOf(status),
      at: iso(at) ?? new Date(0).toISOString(),
    });
    const newest = { order: { createdAt: 'DESC' as const }, take };

    switch (key) {
      case 'members': {
        const rows = await this.members.find({
          where: { registeredAt: Not(IsNull()) },
          relations: { user: true },
          order: { registeredAt: 'DESC' },
          take,
        });
        return rows.map((r) =>
          item(
            r.id,
            [r.user?.firstName, r.user?.lastName].filter(Boolean).join(' ') || r.user?.email || '',
            r.membershipNumber ?? null,
            r.approvalStatus,
            r.registeredAt,
          ),
        );
      }
      case 'marriage': {
        const rows = await this.marriages.find({
          select: ['id', 'groomName', 'brideName', 'applicationNumber', 'status', 'createdAt'],
          ...newest,
        });
        return rows.map((r) =>
          item(r.id, `${r.groomName} & ${r.brideName}`, r.applicationNumber, r.status, r.createdAt),
        );
      }
      case 'goodConduct': {
        const rows = await this.goodConduct.find({
          select: ['id', 'fullNames', 'certificateNumber', 'status', 'createdAt'],
          ...newest,
        });
        return rows.map((r) =>
          item(r.id, r.fullNames, r.certificateNumber ?? null, r.status, r.createdAt),
        );
      }
      case 'tenders': {
        const rows = await this.tenders.find({
          select: ['id', 'companyName', 'applicationNumber', 'status', 'createdAt'],
          ...newest,
        });
        return rows.map((r) =>
          item(r.id, r.companyName, r.applicationNumber, r.status, r.createdAt),
        );
      }
      case 'scholarships': {
        const rows = await this.scholarships.find({
          select: ['id', 'fullNames', 'applicationNumber', 'status', 'createdAt'],
          ...newest,
        });
        return rows.map((r) =>
          item(r.id, r.fullNames, r.applicationNumber ?? null, r.status, r.createdAt),
        );
      }
      case 'jobs': {
        const rows = await this.jobs.find({
          select: ['id', 'fullNames', 'positionAppliedFor', 'status', 'createdAt'],
          ...newest,
        });
        return rows.map((r) =>
          item(r.id, r.fullNames, r.positionAppliedFor, r.status, r.createdAt),
        );
      }
      case 'hajj': {
        const rows = await this.hajj.find({
          select: ['id', 'fullName', 'applicationNumber', 'status', 'createdAt'],
          ...newest,
        });
        return rows.map((r) => item(r.id, r.fullName, r.applicationNumber, r.status, r.createdAt));
      }
      case 'funeral': {
        const rows = await this.funerals.find({
          select: ['id', 'deceasedFullName', 'stage', 'createdAt'],
          ...newest,
        });
        return rows.map((r) => item(r.id, r.deceasedFullName, null, r.stage, r.createdAt));
      }
      case 'dawahQuestions': {
        const rows = await this.questions.find({
          select: ['id', 'title', 'status', 'createdAt'],
          where: { origin: 'member' },
          ...newest,
        });
        return rows.map((r) => item(r.id, r.title, null, r.status, r.createdAt));
      }
    }
  }

  /**
   * Donations that were actually paid. An attempt that is still waiting for the
   * donor's phone, or that failed, is not an arrival: on a quiet day a handful of
   * abandoned attempts would push every real event out of the feed. Those are
   * counted on the dashboard ("awaiting payment") and listed on the Finance page.
   */
  private async latestDonations(take: number): Promise<ActivityItem[]> {
    const rows = await this.donations.find({
      select: ['id', 'donorName', 'isAnonymous', 'amount', 'currency', 'status', 'donatedAt'],
      where: { status: DonationStatus.COMPLETED },
      order: { donatedAt: 'DESC' },
      take,
    });
    return rows.map((r) => ({
      section: 'donations' as const,
      id: r.id,
      // An anonymous donor is hidden on the Finance page; the feed keeps that
      // promise. Empty also when no name was given — the page words both cases.
      title: r.isAnonymous ? '' : (r.donorName?.trim() ?? ''),
      detail: `${Number(r.amount).toLocaleString('en-US')} ${r.currency}`,
      status: r.status,
      outcome: 'approved' as const,
      at: iso(r.donatedAt) ?? new Date(0).toISOString(),
    }));
  }

  private async latestMessages(take: number): Promise<ActivityItem[]> {
    const outcome: Record<string, OutcomeKey> = { unread: 'awaiting', read: 'approved' };
    const rows = await this.messages.find({
      select: ['id', 'name', 'subject', 'status', 'createdAt'],
      order: { createdAt: 'DESC' },
      take,
    });
    return rows.map((r) => ({
      section: 'inbox' as const,
      id: r.id,
      title: r.name,
      detail: r.subject,
      status: r.status,
      outcome: outcome[r.status] ?? 'other',
      at: iso(r.createdAt) ?? new Date(0).toISOString(),
    }));
  }
}

/** Re-exported so the controller can type its answers from one place. */
export { PENDING_SECTIONS };
