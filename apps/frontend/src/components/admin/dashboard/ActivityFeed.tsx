'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ActivityItem, ActivitySection, OutcomeKey } from '@/lib/adminOverviewApi';
import { OUTCOME_COLORS } from '@/components/admin/charts/chartTheme';
import { SECTIONS } from './sections';
import { relativeTime } from './time';

interface Props {
  locale: string;
  /** Null until the first answer; then newest first. */
  items: ActivityItem[] | null;
  limit?: number;
}

/**
 * The five outcomes are one vocabulary for charts; a single row reads better in
 * the words of its own service. A donation is not "approved", it has arrived.
 */
const WORDING: Partial<Record<ActivitySection, Partial<Record<OutcomeKey, string>>>> = {
  donations: { approved: 'received', awaiting: 'awaitingPayment', rejected: 'failed' },
  inbox: { approved: 'read', awaiting: 'unread', other: 'handled' },
  funeral: { approved: 'completed', awaiting: 'inProgress' },
  dawahQuestions: { approved: 'published', awaiting: 'awaitingAnswer' },
};

/**
 * What has just come in, across every section this user can open.
 *
 * Each row opens the record itself where the section has a page per record,
 * and the section's list where it does not.
 */
export function ActivityFeed({ locale, items, limit = 6 }: Props) {
  const t = useTranslations('admin');
  const shown = items?.slice(0, limit) ?? null;

  return (
    <section
      aria-labelledby="dashboard-feed"
      className="flex flex-col rounded-2xl border border-gray-100 bg-white p-4 shadow-sm sm:p-5"
    >
      <h2 id="dashboard-feed" className="text-[13px] font-semibold text-gray-900">
        {t('dashboard.feed.title')}
      </h2>
      <p className="mt-0.5 text-[11.5px] text-gray-400">{t('dashboard.feed.subtitle')}</p>

      {shown === null ? (
        <ul className="mt-3 space-y-3" aria-hidden="true">
          {[0, 1, 2, 3, 4].map((i) => (
            <li key={i} className="flex items-center gap-3">
              <span className="h-8 w-8 rounded-lg bg-gray-100" />
              <span className="flex-1 space-y-1.5">
                <span className="block h-3 w-2/5 rounded bg-gray-100" />
                <span className="block h-2.5 w-3/5 rounded bg-gray-50" />
              </span>
            </li>
          ))}
        </ul>
      ) : shown.length === 0 ? (
        <p className="mt-3 flex-1 rounded-xl bg-gray-50 px-3 py-6 text-center text-[12.5px] text-gray-500">
          {t('dashboard.feed.empty')}
        </p>
      ) : (
        <ul className="-mx-2 mt-2">
          {shown.map((item) => {
            const section = SECTIONS[item.section];
            const Icon = section.icon;
            const wording = WORDING[item.section]?.[item.outcome] ?? item.outcome;
            // The server sends no name for a donor who asked not to be named, or gave none.
            const title =
              item.title ||
              (item.section === 'donations' ? t('dashboard.feed.anonymousDonor') : t('dashboard.feed.unnamed'));
            return (
              <li key={`${item.section}:${item.id}`}>
                <Link
                  href={`/${locale}${section.detail ? section.detail(item.id) : section.href}`}
                  className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rmc-green/40"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-500">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    {/* Names are mostly Latin script: `dir="auto"` keeps the ellipsis at the
                        end of the text, not at its start, when the page itself is Arabic. */}
                    <span dir="auto" className="block truncate text-[13px] font-medium text-gray-800 rtl:text-right">
                      {title}
                    </span>
                    <span className="block truncate text-[11.5px] text-gray-400">
                      {t(section.labelKey)}
                      {item.detail ? `, ${item.detail}` : ''}
                    </span>
                  </span>
                  <span className="shrink-0 text-end">
                    <span className="flex items-center justify-end gap-1.5 text-[11.5px] font-medium text-gray-700">
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: OUTCOME_COLORS[item.outcome] }}
                      />
                      {t(`dashboard.feed.status.${wording}`)}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-gray-400">{relativeTime(item.at, locale)}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
