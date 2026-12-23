'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { GraduationCap, Landmark, Mail, RefreshCw, UserCheck, Users } from 'lucide-react';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { DateRangeFilter } from '@/components/admin/DateRangeFilter';
import { PendingActivities } from '@/components/admin/PendingActivities';
import { TimeSeriesChart } from '@/components/admin/charts/TimeSeriesChart';
import { OutcomeBar, OutcomeLegend, type OutcomeLabels } from '@/components/admin/charts/OutcomeBar';
import { bucketTitle, formatCompact, formatNumber } from '@/components/admin/charts/chartTheme';
import { ActivityFeed } from '@/components/admin/dashboard/ActivityFeed';
import { HeadlineBand } from '@/components/admin/dashboard/HeadlineBand';
import { SECTIONS } from '@/components/admin/dashboard/sections';
import { requestTotals } from '@/components/admin/dashboard/totals';
import { useDashboardData } from '@/components/admin/dashboard/useDashboardData';
import {
  ChartCard, Figure, Registers, ServiceCard, SystemStatus, type RegisterRow,
} from '@/components/admin/dashboard/widgets';
import { useAuth } from '@/contexts/AuthContext';
import { usePendingCounts } from '@/contexts/PendingCountsContext';
import { useDateRange } from '@/hooks/useDateRange';
import type { OverviewSummary } from '@/lib/adminOverviewApi';
import { customRange, hrefWithRange, isAllTime, presetRange, type DateRange } from '@/lib/dateRange';
import { Permission } from '@/lib/permissions';

function PeriodSkeleton() {
  return (
    <div className="space-y-4" aria-hidden="true">
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="h-[320px] animate-pulse rounded-2xl bg-gray-100 motion-reduce:animate-none lg:col-span-2" />
        <div className="h-[320px] animate-pulse rounded-2xl bg-gray-100 motion-reduce:animate-none" />
      </div>
    </div>
  );
}

interface PeriodProps {
  locale: string;
  summary: OverviewSummary;
  /** The range as the administrator chose it, so links carry "Last 30 days" and not two dates. */
  range: DateRange;
  canOpenReports: boolean;
}

/** The charts, the service cards and the registers for the chosen dates. The headline figures are in the band above. */
function Period({ locale, summary, range, canOpenReports }: PeriodProps) {
  const t = useTranslations('admin');
  const { bucket, buckets } = summary.range;

  const open = (href: string) => hrefWithRange(`/${locale}${href}`, range);
  const openDays = (href: string, span: { from: string; to: string }) =>
    hrefWithRange(`/${locale}${href}`, customRange(span.from, span.to));
  // Figures that add up several services belong to the reports page. Someone
  // without it is taken to the per-service cards, each of which they can open.
  const allServices = (span?: { from: string; to: string }) =>
    canOpenReports ? (span ? openDays('/admin/reports', span) : open('/admin/reports')) : '#dashboard-services';

  const { services, received, series: requestSeries, outcomes } = requestTotals(summary);

  const outcomeLabels: OutcomeLabels = {
    awaiting: t('dashboard.outcomes.awaiting'),
    inProgress: t('dashboard.outcomes.inProgress'),
    approved: t('dashboard.outcomes.approved'),
    other: t('dashboard.outcomes.other'),
    rejected: t('dashboard.outcomes.rejected'),
  };

  const { donations, directory } = summary;
  const money = (value: number) => `${donations?.currency ?? 'RWF'} ${formatNumber(value, locale)}`;

  const registers: RegisterRow[] = [];
  if (summary.services.members) {
    registers.push({
      key: 'members',
      href: open('/admin/members'),
      icon: UserCheck,
      label: t('sidebar.members'),
      total: summary.services.members.total,
      added: summary.services.members.received,
    });
  }
  if (directory.users) {
    registers.push({ key: 'users', href: open('/admin/users'), icon: Users, label: t('sidebar.users'), total: directory.users.total, added: directory.users.added });
  }
  if (directory.mosques) {
    registers.push({ key: 'mosques', href: open('/admin/mosques'), icon: Landmark, label: t('sidebar.mosques'), total: directory.mosques.total, added: directory.mosques.added });
  }
  if (directory.schools) {
    registers.push({ key: 'schools', href: open('/admin/schools'), icon: GraduationCap, label: t('sidebar.schools'), total: directory.schools.total, added: directory.schools.added });
  }
  if (directory.subscribers) {
    registers.push({ key: 'subscribers', href: open('/admin/subscribers'), icon: Mail, label: t('sidebar.subscribers'), total: directory.subscribers.total, added: directory.subscribers.added });
  }

  const periodHead = t('dashboard.chart.period');

  return (
    <div className="space-y-4">
      {services.length > 0 && (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            <ChartCard
              className="lg:col-span-2"
              title={t('dashboard.chart.requests.title')}
              subtitle={t(`dashboard.chart.requests.per.${bucket}`)}
              href={allServices()}
              table={{
                head: [periodHead, t('dashboard.chart.requests.column')],
                rows: buckets.map((_, i) => [bucketTitle(summary.range, i, locale), formatNumber(requestSeries[i], locale)]),
              }}
            >
              <TimeSeriesChart
                range={summary.range}
                values={requestSeries}
                variant="area"
                locale={locale}
                height={236}
                formatValue={(value) => t('dashboard.chart.requests.value', { count: value })}
                formatTick={(value) => formatCompact(value, locale)}
                hrefFor={allServices}
                linkLabel={t('dashboard.chart.requests.open')}
                hint={t(`dashboard.chart.hint.${bucket}`)}
                emptyLabel={t('dashboard.chart.requests.empty')}
                summary={t('dashboard.chart.requests.summary', { count: received })}
              />
            </ChartCard>

            <Link
              href={allServices()}
              className="group flex flex-col rounded-2xl border border-gray-100 bg-white p-4 shadow-sm transition-colors hover:border-gray-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rmc-green/40 sm:p-5"
            >
              <h3 className="text-[13px] font-semibold text-gray-900">{t('dashboard.outcomes.title')}</h3>
              <p className="mt-0.5 text-[11.5px] text-gray-400">{t('dashboard.outcomes.subtitle')}</p>
              <OutcomeBar outcomes={outcomes} labels={outcomeLabels} locale={locale} size="tall" className="mt-5" />
              <div className="mt-3 flex-1">
                <OutcomeLegend outcomes={outcomes} labels={outcomeLabels} locale={locale} />
              </div>
            </Link>
          </div>

          <section id="dashboard-services" aria-labelledby="dashboard-services-title" className="scroll-mt-20">
            <h3 id="dashboard-services-title" className="text-[13px] font-semibold text-gray-900">
              {t('dashboard.services.title')}
            </h3>
            <p className="mt-0.5 text-[11.5px] text-gray-400">{t('dashboard.services.subtitle')}</p>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {services.map(({ key, service }) => (
                <ServiceCard
                  key={key}
                  locale={locale}
                  href={open(SECTIONS[key].href)}
                  icon={SECTIONS[key].icon}
                  name={t(SECTIONS[key].labelKey)}
                  summary={service}
                  outcomeLabels={outcomeLabels}
                />
              ))}
            </div>
          </section>
        </>
      )}

      {(donations || registers.length > 0) && (
        <div className="grid gap-4 lg:grid-cols-3">
          {donations && (
            <ChartCard
              className={registers.length > 0 ? 'lg:col-span-2' : 'lg:col-span-3'}
              title={t('dashboard.chart.donations.title')}
              subtitle={t(`dashboard.chart.donations.per.${bucket}`)}
              href={open(SECTIONS.donations.href)}
              table={{
                head: [periodHead, t('dashboard.chart.donations.column', { currency: donations.currency })],
                rows: buckets.map((_, i) => [bucketTitle(summary.range, i, locale), formatNumber(donations.series[i] ?? 0, locale)]),
              }}
              footer={
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
                  <Figure label={t('dashboard.chart.donations.completed')} value={formatNumber(donations.count, locale)} />
                  <Figure label={t('dashboard.chart.donations.pending')} value={formatNumber(donations.pendingCount, locale)} />
                  <Figure label={t('dashboard.chart.donations.failed')} value={formatNumber(donations.failedCount, locale)} />
                  <Figure label={t('dashboard.chart.donations.allTime')} value={money(donations.total)} />
                </dl>
              }
            >
              <TimeSeriesChart
                range={summary.range}
                values={donations.series}
                variant="bars"
                locale={locale}
                height={220}
                formatValue={money}
                formatTick={(value) => formatCompact(value, locale)}
                hrefFor={(span) => openDays(SECTIONS.donations.href, span)}
                linkLabel={t('dashboard.chart.donations.open')}
                hint={t(`dashboard.chart.hint.${bucket}`)}
                emptyLabel={t('dashboard.chart.donations.empty')}
                summary={t('dashboard.chart.donations.summary', { amount: money(donations.received) })}
              />
            </ChartCard>
          )}
          {registers.length > 0 && (
            <Registers locale={locale} rows={registers} className={donations ? '' : 'lg:col-span-3'} />
          )}
        </div>
      )}
    </div>
  );
}

function AdminDashboardContent() {
  const t = useTranslations('admin');
  const { locale } = useParams<{ locale: string }>();
  const { user, hasPermission } = useAuth();
  const { refresh: refreshPending } = usePendingCounts();
  const { range: chosen, setRange } = useDateRange({ defaultPreset: 'last30' });

  // Every figure here is compared with the period before, which "all time" does
  // not have. A link that asks for it gets the default instead.
  const range = isAllTime(chosen) ? presetRange('last30') : chosen;
  const { summary, status, live, liveAt, liveStale, health, refresh } = useDashboardData(range);
  const canOpenReports = hasPermission(Permission.REPORTS_VIEW);

  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? t('dashboard.goodMorning') : hour < 17 ? t('dashboard.goodAfternoon') : t('dashboard.goodEvening');
  const busy = status === 'loading' || status === 'refreshing';

  return (
    <div className="space-y-5">
      {/* The dates sit at the top because everything under them follows them; on a
          wide screen the bar stays in view while the page scrolls. */}
      <header className="-mx-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 sm:-mx-5 sm:px-5 lg:sticky lg:top-0 lg:z-20 lg:-mt-2 lg:border-b lg:border-gray-200/70 lg:bg-gray-50 lg:py-2.5">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold text-gray-900 sm:text-xl">
            {user?.firstName ? `${greeting}, ${user.firstName}` : greeting}
          </h1>
          <p className="mt-0.5 text-[12.5px] text-gray-500">{t('dashboard.subtitle')}</p>
        </div>
        {/* Refresh first, dates last: the list of dates opens from the right edge, and
            on a phone this row is the full width, so it never runs off the screen. */}
        <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-end">
          <button
            type="button"
            onClick={() => {
              refresh();
              refreshPending();
            }}
            disabled={busy}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 text-[12.5px] font-medium text-gray-700 transition-colors hover:border-gray-300 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rmc-green/40 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin motion-reduce:animate-none' : ''}`} />
            {t('dashboard.refresh')}
          </button>
          <DateRangeFilter value={range} onChange={setRange} allowAll={false} align="end" />
        </div>
      </header>

      {status === 'error' && !summary ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-100 bg-red-50 px-4 py-3.5">
          <p className="text-[13px] text-red-800">{t('dashboard.period.error')}</p>
          <button
            type="button"
            onClick={refresh}
            className="h-8 rounded-lg bg-white px-3 text-[12.5px] font-semibold text-red-800 ring-1 ring-red-200 transition-colors hover:bg-red-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
          >
            {t('dashboard.period.retry')}
          </button>
        </div>
      ) : (
        <HeadlineBand
          locale={locale}
          summary={summary}
          live={live}
          liveAt={liveAt}
          stale={liveStale}
          range={range}
          canOpenReports={canOpenReports}
          refreshing={status === 'refreshing'}
        />
      )}

      {/* What is waiting and what has just come in: true this minute, whatever the dates. */}
      <div className="flex flex-col gap-4 xl:flex-row xl:items-stretch">
        <div className="empty:hidden xl:w-[58%] [&>section]:h-full">
          <PendingActivities columns={2} />
        </div>
        <div className="min-w-0 flex-1 [&>section]:h-full">
          <ActivityFeed locale={locale} items={live?.activity ?? null} />
        </div>
      </div>

      {summary ? (
        <div
          aria-busy={status === 'refreshing'}
          className={`transition-opacity duration-200 ${status === 'refreshing' ? 'opacity-60' : ''}`}
        >
          <Period locale={locale} summary={summary} range={range} canOpenReports={canOpenReports} />
        </div>
      ) : status === 'error' ? null : (
        <PeriodSkeleton />
      )}

      <SystemStatus locale={locale} health={health} />
    </div>
  );
}

export default function AdminDashboardPage() {
  return (
    <ProtectedRoute roles={['operator', 'admin', 'superadmin', 'marriage_officer']}>
      <AdminDashboardContent />
    </ProtectedRoute>
  );
}
