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
