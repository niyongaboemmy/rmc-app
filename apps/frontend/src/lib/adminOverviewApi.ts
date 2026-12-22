import { apiClient } from '@/lib/api';

/** The admin sections that can have work waiting on staff. Mirrors the backend. */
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

/**
 * How many items are waiting for staff, per section.
 *
 * A section is ABSENT — not zero — when the signed-in user may not open it, so
 * "no key" means "show nothing", never "show 0".
 */
export type PendingCounts = Partial<Record<PendingSection, number>>;

export const adminOverviewApi = {
  pending: async (): Promise<PendingCounts> => {
    const res = await apiClient.get('/admin/overview/pending');
    return res.data.data ?? res.data;
  },
};

// ── The dashboard ─────────────────────────────────────────────────────────────

/** How finely the range is cut for a chart. */
export type OverviewBucket = 'day' | 'week' | 'month';

export interface OverviewRange {
  /** First and last calendar day (Rwanda time), both included. */
  from: string;
  to: string;
  days: number;
  /** The period of the same length immediately before. */
  previousFrom: string;
  previousTo: string;
  bucket: OverviewBucket;
  /** The first day of each bucket, oldest first. Every series lines up with this. */
  buckets: string[];
}

/**
 * Where a request stands, in the five answers that mean the same thing in every
 * service. In the order they are drawn: the order is what keeps green and red
 * from sitting next to each other, which is the pair colour-blind readers
 * cannot tell apart. Mirrors the backend.
 */
export const OUTCOME_KEYS = ['awaiting', 'inProgress', 'approved', 'other', 'rejected'] as const;
export type OutcomeKey = (typeof OUTCOME_KEYS)[number];
export type Outcomes = Record<OutcomeKey, number>;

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
  received: number;
  previousReceived: number;
  count: number;
  previousCount: number;
  pendingCount: number;
  failedCount: number;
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

export interface DirectoryEntry {
  total: number;
  added: number;
  previous: number;
}

export type DirectoryKey = 'users' | 'mosques' | 'schools' | 'subscribers';

export interface OverviewSummary {
  range: OverviewRange;
  generatedAt: string;
  /** A section is ABSENT — not zero — when the signed-in user may not open it. */
  services: Partial<Record<PendingSection, ServiceSummary>>;
  donations?: DonationsSummary;
  inbox?: InboxSummary;
  directory: Partial<Record<DirectoryKey, DirectoryEntry>>;
}

export type ActivitySection = PendingSection | 'donations' | 'inbox';

export interface ActivityItem {
  section: ActivitySection;
  id: string;
  title: string;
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

export type ServiceState = 'ok' | 'error';

export interface SystemHealth {
  api: ServiceState;
  database: ServiceState;
  redis: ServiceState;
  /** Round trip of the health request, as this browser saw it. */
  latencyMs: number | null;
  checkedAt: string;
}

export const dashboardApi = {
  /** Either end may be left out: the server fills it in (last 30 days up to today). */
  summary: async (range: { from?: string; to?: string }): Promise<OverviewSummary> => {
    const res = await apiClient.get('/admin/overview/summary', { params: range });
    return res.data.data ?? res.data;
  },

  live: async (): Promise<OverviewLive> => {
    const res = await apiClient.get('/admin/overview/live');
    return res.data.data ?? res.data;
  },

  /**
   * Whether the API, its database and its cache answer — asked of the same
   * health endpoint the deploy gate reads, never assumed.
   *
   * The endpoint answers 503 with the per-service states when Postgres is down,
   * so a failed request is still read for what it says before the API itself is
   * called unreachable.
   */
  health: async (): Promise<SystemHealth> => {
    const started = performance.now();
    const checkedAt = new Date().toISOString();
    const elapsed = () => Math.round(performance.now() - started);
    try {
      const res = await apiClient.get('/health');
      const services = (res.data?.data ?? res.data)?.services ?? {};
      return {
        api: 'ok',
        database: services.database === 'ok' ? 'ok' : 'error',
        redis: services.redis === 'ok' ? 'ok' : 'error',
        latencyMs: elapsed(),
        checkedAt,
      };
    } catch (err) {
      const response = (
        err as { response?: { data?: { error?: { details?: Array<Record<string, string>> } } } }
      ).response;
      // No response at all: the API did not answer, so nothing behind it can be vouched for.
      if (!response) {
        return { api: 'error', database: 'error', redis: 'error', latencyMs: null, checkedAt };
      }
      const services = response.data?.error?.details?.[0] ?? {};
      return {
        api: 'ok',
        database: services.database === 'ok' ? 'ok' : 'error',
        redis: services.redis === 'ok' ? 'ok' : 'error',
        latencyMs: elapsed(),
        checkedAt,
      };
    }
  },
};
