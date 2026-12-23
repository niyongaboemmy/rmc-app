'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  ArrowUpRight, Award, Briefcase, CheckCircle2, ClipboardCheck, Compass, Heart, Inbox,
  MessagesSquare, Moon, ShieldCheck, UserCheck,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useInboxUnread } from '@/contexts/InboxUnreadContext';
import { usePendingCounts } from '@/contexts/PendingCountsContext';
import { Permission } from '@/lib/permissions';

interface Row {
  key: string;
  /** Undefined when this user may not open the section — the row is not shown. */
  count: number | undefined;
  href: string;
  icon: React.ElementType;
  label: string;
  hint: string;
  /** Unread messages are a different thing from work awaiting a decision. */
  tone?: 'pending' | 'unread';
}

const TONES = {
  pending: { chip: 'bg-amber-50 text-amber-600', tag: 'bg-amber-100 text-amber-800', hover: 'hover:border-amber-200 hover:bg-amber-50/40' },
  unread: { chip: 'bg-red-50 text-red-500', tag: 'bg-red-100 text-red-700', hover: 'hover:border-red-200 hover:bg-red-50/40' },
};

/**
 * Everything waiting on staff, in one place: one tagged row per section, each
 * a link to the page where that queue is cleared.
 *
 * It shows the same numbers as the sidebar tags (they share one request), and
 * only the sections this user can open. Sections with nothing waiting are left
 * out, so the panel is as long as the work is.
 *
 * `columns` caps how many rows sit side by side, for when the panel is given
 * only part of the page's width.
 */
export function PendingActivities({ columns = 3 }: { columns?: 2 | 3 } = {}) {
  const t = useTranslations('admin');
  const { locale } = useParams<{ locale: string }>();
  const { hasPermission } = useAuth();
  const { counts, ready } = usePendingCounts();
  const { unread } = useInboxUnread();

  // Until the server has answered there is nothing true to say — in particular
  // not "you're all caught up".
  if (!ready) return null;

  const rows: Row[] = [
    { key: 'members',        count: counts.members,        href: '/admin/members',                       icon: UserCheck,      label: t('dashboard.pending.sections.members'),        hint: t('dashboard.pending.hint.approval') },
    { key: 'marriage',       count: counts.marriage,       href: '/admin/marriage',                      icon: Heart,          label: t('dashboard.pending.sections.marriage'),       hint: t('dashboard.pending.hint.review')   },
    { key: 'goodConduct',    count: counts.goodConduct,    href: '/admin/good-conduct',                  icon: ShieldCheck,    label: t('dashboard.pending.sections.goodConduct'),    hint: t('dashboard.pending.hint.review')   },
    { key: 'tenders',        count: counts.tenders,        href: '/admin/tenders/applications',          icon: ClipboardCheck, label: t('dashboard.pending.sections.tenders'),        hint: t('dashboard.pending.hint.review')   },
    { key: 'scholarships',   count: counts.scholarships,   href: '/admin/scholarships/applications',     icon: Award,          label: t('dashboard.pending.sections.scholarships'),   hint: t('dashboard.pending.hint.review')   },
    { key: 'jobs',           count: counts.jobs,           href: '/admin/jobs/applications',             icon: Briefcase,      label: t('dashboard.pending.sections.jobs'),           hint: t('dashboard.pending.hint.review')   },
    { key: 'hajj',           count: counts.hajj,           href: '/admin/hajj',                          icon: Compass,        label: t('dashboard.pending.sections.hajj'),           hint: t('dashboard.pending.hint.review')   },
    { key: 'funeral',        count: counts.funeral,        href: '/admin/funeral',                       icon: Moon,           label: t('dashboard.pending.sections.funeral'),        hint: t('dashboard.pending.hint.progress') },
    { key: 'dawahQuestions', count: counts.dawahQuestions, href: '/admin/dawah/discussions/submissions', icon: MessagesSquare, label: t('dashboard.pending.sections.dawahQuestions'), hint: t('dashboard.pending.hint.answer')   },
    {
      key: 'inbox',
      count: hasPermission(Permission.CONTACT_MESSAGES_VIEW) ? unread : undefined,
      href: '/admin/inbox',
      icon: Inbox,
      label: t('dashboard.pending.sections.inbox'),
      hint: t('dashboard.pending.hint.unread'),
      tone: 'unread',
    },
  ];

  const visible = rows.filter((r) => r.count !== undefined);
  // A user whose role has no queue at all has no use for an empty "caught up" card.
  if (visible.length === 0) return null;

  const waiting = visible.filter((r) => (r.count ?? 0) > 0);
  const pendingTotal = waiting
    .filter((r) => r.tone !== 'unread')
    .reduce((sum, r) => sum + (r.count ?? 0), 0);

  return (
    <section
      aria-labelledby="pending-activities-title"
      className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2 mb-3 sm:mb-4">
        <div>
          <h2 id="pending-activities-title" className="text-[13px] font-semibold text-gray-900">
            {t('dashboard.pending.title')}
          </h2>
          <p className="text-[11px] text-gray-400 mt-0.5">{t('dashboard.pending.subtitle')}</p>
        </div>
        {pendingTotal > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-800 tabular-nums">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
            {t('sidebar.pendingTag', { count: pendingTotal })}
          </span>
        )}
      </div>

      {waiting.length === 0 ? (
        <p className="flex items-center gap-2 rounded-xl bg-rmc-green-light/40 px-3 py-3 text-[12.5px] font-medium text-rmc-green-dark">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-rmc-green" />
          {t('dashboard.pending.empty')}
        </p>
      ) : (
        <ul className={`grid grid-cols-1 sm:grid-cols-2 gap-2 ${columns === 3 ? 'xl:grid-cols-3' : ''}`}>
          {waiting.map(({ key, count, href, icon: Icon, label, hint, tone = 'pending' }) => (
            <li key={key}>
              <Link
                href={`/${locale}${href}`}
                className={`group flex items-center gap-3 rounded-xl border border-gray-100 px-3 py-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rmc-green/40 ${TONES[tone].hover}`}
              >
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${TONES[tone].chip}`}>
                  <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium leading-snug text-gray-800">{label}</span>
                  <span className="block truncate text-[11px] text-gray-400">{hint}</span>
                </span>
                <span className={`inline-flex h-6 min-w-[24px] shrink-0 items-center justify-center rounded-full px-2 text-[12px] font-bold tabular-nums ${TONES[tone].tag}`}>
                  {(count ?? 0) > 99 ? '99+' : count}
                </span>
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-gray-300 transition-colors group-hover:text-gray-500 rtl:-scale-x-100" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
