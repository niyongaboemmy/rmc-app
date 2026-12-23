'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ArrowUpRight } from 'lucide-react';
import type { OverviewLive, OverviewSummary } from '@/lib/adminOverviewApi';
import { formatRange, hrefWithRange, type DateRange } from '@/lib/dateRange';
import { formatHeadline, formatNumber } from '@/components/admin/charts/chartTheme';
import { Sparkline } from '@/components/admin/charts/Sparkline';
import { SECTIONS } from './sections';
import { relativeTime } from './time';
import { requestTotals } from './totals';
import { Delta } from './widgets';

interface Props {
  locale: string;
  /** Null until the first answer for the chosen dates. */
  summary: OverviewSummary | null;
  /** Today's figures, polled on their own clock; null until the first answer. */
  live: OverviewLive | null;
  liveAt: number | null;
  stale: boolean;
  /** The dates as the administrator chose them, so links carry "Last 30 days" and not two dates. */
  range: DateRange;
  /** Whether this user can open the cross-service reports page. */
  canOpenReports: boolean;
  /** New dates were chosen and their figures are on the way. */
  refreshing: boolean;
}

interface Cell {
  key: string;
  label: string;
  href: string;
  value: string;
  /** Small print before the value: a currency. */
  unit?: string;
  series?: number[];
  /** The line under the value: a change against the period before, or a breakdown. */
  line: ReactNode;
  /** The last line: what is true this minute. */
  note: string;
  /** A live figure, watched so the cell can show that it just moved. */
  watch: number;
}

const COLUMNS: Record<number, string> = {
  1: 'lg:grid-cols-1',
  2: 'lg:grid-cols-2',
  3: 'lg:grid-cols-3',
  4: 'lg:grid-cols-4',
};

/** True for a moment after `value` changes — never on first sight of it. */
function useJustChanged(value: number): boolean {
  const seen = useRef<number | null>(null);
  const [changed, setChanged] = useState(false);

  useEffect(() => {
    const previous = seen.current;
    seen.current = value;
    if (previous === null || previous === value) return;
    setChanged(true);
    const id = setTimeout(() => setChanged(false), 1800);
    return () => clearTimeout(id);
  }, [value]);

  return changed;
}

function BandCell({ cell }: { cell: Cell }) {
  const changed = useJustChanged(cell.watch);
  // A long figure ("RWF 2,005,500") needs the whole row; the trend line is the
  // part that can go, and the chart below draws the same series anyway.
  const roomy = (cell.unit ? cell.unit.length + 1 : 0) + cell.value.length <= 9;
  // …and a smaller size wherever the cell is narrow: two across on a phone, four
  // across on a small laptop. A money figure is never cut short or abbreviated.
  const size =
    cell.value.length > 7 ? 'text-[20px] sm:text-[28px] lg:text-[20px] xl:text-[28px]' : 'text-[26px] sm:text-[28px]';
  return (
    <Link
      href={cell.href}
      className={`group relative block px-4 py-4 transition-colors duration-700 last:odd:col-span-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70 sm:px-5 lg:last:odd:col-span-1 ${
        changed ? 'bg-rmc-green' : 'bg-rmc-green-dark hover:bg-[#186A42]'
      }`}
    >
      <div className="flex items-center justify-between gap-2 text-[12.5px] text-white/75">
        {cell.label}
        <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-white/40 transition-colors group-hover:text-white rtl:-scale-x-100" />
      </div>
      <div className="mt-2 flex h-[30px] items-end justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-1.5">
          {cell.unit && <span className="text-[12px] font-semibold text-white/70">{cell.unit}</span>}
          <span className={`font-bold leading-none text-white ${size}`}>{cell.value}</span>
        </div>
        {cell.series && cell.series.length > 1 && roomy && (
          <Sparkline
            values={cell.series}
            width={72}
            height={24}
            color="rgba(255,255,255,0.9)"
            flatColor="rgba(255,255,255,0.3)"
            className="hidden shrink-0 sm:block"
          />
        )}
      </div>
      <div className="mt-3 flex min-h-[22px] flex-wrap items-center gap-x-1.5 gap-y-1 text-[11.5px] text-white/75">
        {cell.line}
      </div>
      <p className="mt-1.5 truncate text-[11.5px] text-white/60">{cell.note}</p>
    </Link>
  );
}

/** "Live, updated 12 sec ago" — its own component so its clock re-renders nothing else. */
function LiveStamp({ locale, liveAt, stale }: Pick<Props, 'locale' | 'liveAt' | 'stale'>) {
  const t = useTranslations('admin.dashboard.now');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, [liveAt]);

  if (liveAt === null) return null;
  return (
    <p className="flex items-center gap-2 text-[12px] text-white/75" aria-live="off">
      <span className="relative flex h-2 w-2" aria-hidden="true">
        {!stale && (
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-300 opacity-70 motion-reduce:animate-none" />
        )}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${stale ? 'bg-amber-300' : 'bg-emerald-300'}`} />
      </span>
      <span>
        <span className="font-semibold text-white">{stale ? t('paused') : t('live')}</span>
        {', '}
        {t('updated', { when: relativeTime(liveAt, locale, now) })}
      </span>
    </p>
  );
}

/**
 * The headline figures for the dates chosen at the top of the page.
 *
 * The one loud block here. Each figure is the period's; the last line of each
 * cell is what is true this minute — how many came in today, what is unread —
 * and keeps itself up to date, so the band is worth a glance at any hour, not
 * only once the day's first request has arrived.
 */
export function HeadlineBand({ locale, summary, live, liveAt, stale, range, canOpenReports, refreshing }: Props) {
  const t = useTranslations('admin');
  const open = (href: string) => hrefWithRange(`/${locale}${href}`, range);

  const cells: Cell[] = [];
  if (summary) {
    const versus = <span>{t('dashboard.delta.vsPrevious')}</span>;
    const { services, received, previous, series, outcomes, decided } = requestTotals(summary);
    // When the dates chosen are today alone, a "today" line under each figure would repeat it.
    const oneDay = summary.range.from === summary.range.to && summary.range.to === live?.today;

    if (services.length > 0) {
      const today = services.reduce((sum, { key }) => sum + (live?.services[key]?.today ?? 0), 0);
      const latest = services
        .map(({ key }) => live?.services[key]?.latestAt)
        .filter((at): at is string => !!at)
        .sort()
        .pop();
      // Without the reports page, open the service that received the most.
      const busiest = [...services].sort((a, b) => b.service.received - a.service.received)[0].key;
      const all = canOpenReports ? open('/admin/reports') : open(SECTIONS[busiest].href);

      cells.push({
        key: 'requests',
        label: t('dashboard.kpi.requests'),
        href: all,
        value: formatNumber(received, locale),
        series,
        line: (
          <>
            <Delta current={received} previous={previous} onDark />
            {versus}
          </>
        ),
        note:
          today > 0 && !oneDay
            ? t('dashboard.band.today', { count: formatNumber(today, locale) })
            : latest
              ? t('dashboard.now.requestsLatest', { when: relativeTime(latest, locale) })
              : live
                ? t('dashboard.now.requestsNone')
                : '',
        watch: today,
      });
      cells.push({
        key: 'decided',
        label: t('dashboard.kpi.decided'),
        href: all,
        value: received > 0 ? `${Math.round((decided / received) * 100)}%` : '—',
        line: (
          <span>
            {t('dashboard.kpi.decidedOf', {
              decided: formatNumber(decided, locale),
              total: formatNumber(received, locale),
            })}
          </span>
        ),
        note: t('dashboard.band.waiting', { count: outcomes.awaiting }),
        watch: outcomes.awaiting,
      });
    }

    if (summary.donations) {
      const { donations } = summary;
      const receivedToday = live?.donations?.receivedToday ?? 0;
      cells.push({
        key: 'donations',
        label: t('dashboard.kpi.donations'),
        href: open(SECTIONS.donations.href),
        unit: donations.currency,
        value: formatHeadline(donations.received, locale),
        series: donations.series,
        line: (
          <>
            <Delta current={donations.received} previous={donations.previousReceived} moreIsGood onDark />
            {versus}
          </>
        ),
        note:
          receivedToday > 0 && !oneDay
            ? t('dashboard.band.moneyToday', { amount: `${donations.currency} ${formatNumber(receivedToday, locale)}` })
            : donations.pendingCount > 0
              ? t('dashboard.now.donationsAwaiting', { count: donations.count, awaiting: donations.pendingCount })
              : t('dashboard.now.donationsCount', { count: donations.count }),
        watch: receivedToday,
      });
    }

    if (summary.inbox) {
      const { inbox } = summary;
      const unread = live?.inbox?.unread ?? inbox.unread;
      cells.push({
        key: 'messages',
        label: t('dashboard.kpi.messages'),
        href: open(SECTIONS.inbox.href),
        value: formatNumber(inbox.received, locale),
        series: inbox.series,
        line: (
          <>
            <Delta current={inbox.received} previous={inbox.previous} onDark />
            {versus}
          </>
        ),
        note: t('dashboard.now.messagesUnread', { count: unread }),
        watch: unread,
      });
    }
  }

  // Loaded, and nothing this user may see is counted: no band at all.
  if (summary && cells.length === 0) return null;

  // A named period reads as its name, with its dates beside what it is compared to.
  const named = range.preset !== 'custom';
  const dates = summary ? formatRange(summary.range, locale) : formatRange(range, locale);
  const before = summary
    ? formatRange({ from: summary.range.previousFrom, to: summary.range.previousTo }, locale)
    : null;

  return (
    <section aria-labelledby="dashboard-headline" className="overflow-hidden rounded-2xl bg-rmc-green-dark shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 pb-3 pt-4 sm:px-5">
        <div className="min-w-0">
          <h2 id="dashboard-headline" className="text-[15px] font-semibold text-white">
            {named ? t(`dateRange.presets.${range.preset}`) : dates}
          </h2>
          {before && (
            <p className="mt-0.5 text-[12px] text-white/70">
              {named
                ? t('dashboard.period.compared', { range: dates, previous: before })
                : t('dashboard.band.compared', { previous: before })}
            </p>
          )}
        </div>
        <LiveStamp locale={locale} liveAt={liveAt} stale={stale} />
      </div>

      {summary ? (
        <div
          aria-busy={refreshing}
          className={`grid grid-cols-2 gap-px border-t border-white/10 bg-white/10 transition-opacity duration-200 ${
            refreshing ? 'opacity-60' : ''
          } ${COLUMNS[cells.length] ?? 'lg:grid-cols-4'}`}
        >
          {cells.map((cell) => (
            <BandCell key={cell.key} cell={cell} />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-px border-t border-white/10 bg-white/10 lg:grid-cols-4" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="bg-rmc-green-dark px-4 py-4 sm:px-5">
              <div className="h-3 w-24 rounded bg-white/15" />
              <div className="mt-3 h-7 w-16 rounded bg-white/15" />
              <div className="mt-4 h-3 w-32 rounded bg-white/10" />
              <div className="mt-2.5 h-3 w-24 rounded bg-white/10" />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
