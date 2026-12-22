'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ArrowUpRight } from 'lucide-react';
import { PENDING_SECTIONS, type OverviewLive } from '@/lib/adminOverviewApi';
import { hrefWithRange, platformToday, presetRange } from '@/lib/dateRange';
import { formatHeadline, formatNumber } from '@/components/admin/charts/chartTheme';
import { SECTIONS } from './sections';
import { longDay, relativeTime } from './time';

interface Props {
  locale: string;
  live: OverviewLive | null;
  liveAt: number | null;
  stale: boolean;
  /** Whether this user can open the cross-service reports page. */
  canOpenReports: boolean;
}

interface Cell {
  key: string;
  label: string;
  value: string;
  /** The raw figure, watched so the cell can show that it just moved. */
  watch: number;
  note: string;
  href: string;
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

function LiveCell({ cell }: { cell: Cell }) {
  const changed = useJustChanged(cell.watch);
  return (
    <Link
      href={cell.href}
      className={`group relative block px-4 py-4 transition-colors duration-700 last:odd:col-span-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70 sm:px-5 lg:last:odd:col-span-1 ${
        changed ? 'bg-rmc-green' : 'bg-rmc-green-dark hover:bg-[#186A42]'
      }`}
    >
      <span className="flex items-center justify-between gap-2 text-[12.5px] text-white/75">
        {cell.label}
        <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-white/40 transition-colors group-hover:text-white rtl:-scale-x-100" />
      </span>
      <span className="mt-1.5 block text-[26px] font-bold leading-none text-white sm:text-[28px]">{cell.value}</span>
      <span className="mt-2 block truncate text-[11.5px] text-white/65">{cell.note}</span>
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
 * Today, as it stands this minute.
 *
 * The one loud block on the page. These figures refresh on their own and do
 * not follow the date filter further down — which is why they sit above it, in
 * a block that looks like nothing else here.
 */
export function LiveBand({ locale, live, liveAt, stale, canOpenReports }: Props) {
  const t = useTranslations('admin.dashboard.now');
  const today = presetRange('today', live?.today ?? platformToday());
  const open = (href: string, ranged = true) => (ranged ? hrefWithRange(`/${locale}${href}`, today) : `/${locale}${href}`);

  const cells: Cell[] = [];
  if (live) {
    const services = PENDING_SECTIONS.filter((key) => live.services[key]);
    if (services.length > 0) {
      const arrived = services.reduce((sum, key) => sum + (live.services[key]?.today ?? 0), 0);
      const latest = services
        .map((key) => live.services[key]?.latestAt)
        .filter((at): at is string => !!at)
        .sort()
        .pop();
      // Without the reports page, open the service that received the most today.
      const busiest = [...services].sort(
        (a, b) => (live.services[b]?.today ?? 0) - (live.services[a]?.today ?? 0),
      )[0];
      cells.push({
        key: 'requests',
        label: t('requests'),
        value: formatNumber(arrived, locale),
        watch: arrived,
        note: latest ? t('requestsLatest', { when: relativeTime(latest, locale) }) : t('requestsNone'),
        href: open(canOpenReports ? '/admin/reports' : SECTIONS[busiest].href),
      });
    }
    if (live.donations) {
      const { receivedToday, countToday, awaitingPayment } = live.donations;
      cells.push({
        key: 'donations',
        label: t('donations'),
        value: `RWF ${formatHeadline(receivedToday, locale)}`,
        watch: receivedToday,
        note:
          awaitingPayment > 0
            ? t('donationsAwaiting', { count: countToday, awaiting: awaitingPayment })
            : t('donationsCount', { count: countToday }),
        href: open(SECTIONS.donations.href),
      });
    }
    if (live.inbox) {
      cells.push({
        key: 'messages',
        label: t('messages'),
        value: formatNumber(live.inbox.today, locale),
        watch: live.inbox.today,
        note: t('messagesUnread', { count: live.inbox.unread }),
        href: open(SECTIONS.inbox.href),
      });
    }
    if (live.users) {
      cells.push({
        key: 'people',
        label: t('signedIn'),
        value: formatNumber(live.users.signedInToday, locale),
        watch: live.users.signedInToday,
        note: t('joined', { count: live.users.joinedToday }),
        // Not narrowed to today: the users list filters on when an account was
        // created, and that would hide everyone who merely signed in.
        href: open('/admin/users', false),
      });
    }
  }

  // Loaded, and nothing this user may see is counted by the day: no band at all.
  if (live && cells.length === 0) return null;

  return (
    <section aria-labelledby="dashboard-now" className="overflow-hidden rounded-2xl bg-rmc-green-dark shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 pb-3 pt-4 sm:px-5">
        <h2 id="dashboard-now" className="text-[14px] font-semibold text-white">
          {t('title', { date: longDay(live?.today ?? platformToday(), locale) })}
        </h2>
        <LiveStamp locale={locale} liveAt={liveAt} stale={stale} />
      </div>

      {live ? (
        <div className={`grid grid-cols-2 gap-px border-t border-white/10 bg-white/10 ${COLUMNS[cells.length] ?? 'lg:grid-cols-4'}`}>
          {cells.map((cell) => (
            <LiveCell key={cell.key} cell={cell} />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-px border-t border-white/10 bg-white/10 lg:grid-cols-4" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="bg-rmc-green-dark px-4 py-4 sm:px-5">
              <div className="h-3 w-24 rounded bg-white/15" />
              <div className="mt-3 h-7 w-16 rounded bg-white/15" />
              <div className="mt-3 h-3 w-28 rounded bg-white/10" />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
