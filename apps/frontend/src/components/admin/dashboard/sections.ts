import {
  Award, Briefcase, ClipboardCheck, Compass, Heart, Inbox, MessagesSquare, Moon, ShieldCheck,
  UserCheck, Wallet, type LucideIcon,
} from 'lucide-react';
import type { ActivitySection } from '@/lib/adminOverviewApi';

export interface SectionMeta {
  /** The page, under `/{locale}`, that lists this section's records. */
  href: string;
  icon: LucideIcon;
  /** Its name, as a message key under `admin`. */
  labelKey: string;
  /** The page of a single record, for the sections that have one. */
  detail?: (id: string) => string;
}

/**
 * Where each thing the dashboard counts lives. Every card, row and chart links
 * through this one table, so a figure and the page that explains it cannot
 * drift apart.
 */
export const SECTIONS: Record<ActivitySection, SectionMeta> = {
  members: { href: '/admin/members', icon: UserCheck, labelKey: 'dashboard.pending.sections.members' },
  marriage: {
    href: '/admin/marriage',
    icon: Heart,
    labelKey: 'dashboard.pending.sections.marriage',
    detail: (id) => `/admin/marriage/${id}`,
  },
  goodConduct: {
    href: '/admin/good-conduct',
    icon: ShieldCheck,
    labelKey: 'dashboard.pending.sections.goodConduct',
    detail: (id) => `/admin/good-conduct/${id}`,
  },
  tenders: {
    href: '/admin/tenders/applications',
    icon: ClipboardCheck,
    labelKey: 'dashboard.pending.sections.tenders',
    detail: (id) => `/admin/tenders/applications/${id}`,
  },
  scholarships: {
    href: '/admin/scholarships/applications',
    icon: Award,
    labelKey: 'dashboard.pending.sections.scholarships',
    detail: (id) => `/admin/scholarships/applications/${id}`,
  },
  jobs: {
    href: '/admin/jobs/applications',
    icon: Briefcase,
    labelKey: 'dashboard.pending.sections.jobs',
    detail: (id) => `/admin/jobs/applications/${id}`,
  },
  hajj: { href: '/admin/hajj', icon: Compass, labelKey: 'dashboard.pending.sections.hajj' },
  funeral: {
    href: '/admin/funeral',
    icon: Moon,
    labelKey: 'dashboard.pending.sections.funeral',
    detail: (id) => `/admin/funeral/requests/${id}`,
  },
  dawahQuestions: {
    href: '/admin/dawah/discussions/submissions',
    icon: MessagesSquare,
    labelKey: 'dashboard.pending.sections.dawahQuestions',
  },
  donations: { href: '/admin/donations', icon: Wallet, labelKey: 'sidebar.donations' },
  inbox: { href: '/admin/inbox', icon: Inbox, labelKey: 'sidebar.inbox' },
};
