'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  AlertTriangle, ArrowUpRight, CheckCircle2, Minus, TrendingDown, TrendingUp, type LucideIcon,
} from 'lucide-react';
import type { ServiceSummary, SystemHealth } from '@/lib/adminOverviewApi';
import { formatNumber, percentChange } from '@/components/admin/charts/chartTheme';
import { OutcomeBar, type OutcomeLabels } from '@/components/admin/charts/OutcomeBar';
import { Sparkline } from '@/components/admin/charts/Sparkline';
import { relativeTime } from './time';

const CARD = 'rounded-2xl border border-gray-100 bg-white shadow-sm';
const CARD_LINK = `${CARD} transition-colors hover:border-gray-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rmc-green/40`;

// ── Change against the period before ──────────────────────────────────────────

interface DeltaProps {
  current: number;
  previous: number;
  /**
   * Whether more is plainly better. True for money received. More requests is
   * neither good nor bad — it is workload — so those stay grey.
   */
  moreIsGood?: boolean;
}

/** "+12%", with an arrow: never colour alone, and no colour at all unless a direction is good news. */
export function Delta({ current, previous, moreIsGood = false }: DeltaProps) {
  const t = useTranslations('admin.dashboard.delta');
  const change = percentChange(current, previous);

  let Icon = Minus;
  let text = t('same');
  let direction: 'up' | 'down' | 'flat' = 'flat';
  if (previous === 0 && current > 0) {
    // From nothing to something has no percentage; saying "+100%" would be invented.
    Icon = TrendingUp;
    text = t('new');
    direction = 'up';
  } else if (change !== null && change !== 0) {
    Icon = change > 0 ? TrendingUp : TrendingDown;
    text = `${change > 0 ? '+' : '−'}${Math.abs(change)}%`;
    direction = change > 0 ? 'up' : 'down';
  }

  const tone =
    !moreIsGood || direction === 'flat'
      ? 'bg-gray-100 text-gray-600'
      : direction === 'up'
        ? 'bg-emerald-50 text-emerald-700'
        : 'bg-red-50 text-red-700';

  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-semibold tabular-nums ${tone}`}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {/* Left to right even in Arabic, or "+12%" comes out as "%12+". */}
      <span dir="ltr">{text}</span>
    </span>
  );
}

// ── Headline figure ───────────────────────────────────────────────────────────

interface KpiTileProps {
  href: string;
  label: string;
  value: string;
  /** Small print after the value: a currency, a unit. */
  unit?: string;
  /** The line under the value: a delta and what it is against, or a breakdown. */
  children: ReactNode;
  /** A sparkline, set beside the value. */
  visual?: ReactNode;
}

export function KpiTile({ href, label, value, unit, children, visual }: KpiTileProps) {
  return (
    <Link href={href} className={`group block p-4 ${CARD_LINK}`}>
      <div className="flex items-center justify-between gap-2 text-[12.5px] text-gray-500">
        {label}
        <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-gray-300 transition-colors group-hover:text-gray-600 rtl:-scale-x-100" />
      </div>
      <div className="mt-2 flex h-[30px] items-end justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-1.5">
          {unit && <span className="text-[12px] font-semibold text-gray-500">{unit}</span>}
          <span className="text-[26px] font-bold leading-none text-gray-900">{value}</span>
        </div>
        {visual}
      </div>
      <div className="mt-3 flex min-h-[24px] flex-wrap items-center gap-x-1.5 gap-y-1 text-[11.5px] text-gray-500">
        {children}
      </div>
    </Link>
  );
}

// ── A chart in a card ─────────────────────────────────────────────────────────

interface ChartCardProps {
  title: string;
  subtitle: string;
  /** The page the whole card stands for. The plot inside may narrow it further. */
  href: string;
  table: { head: [string, string]; rows: Array<[string, string]> };
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}

/**
 * A chart with its title, its table twin and a link to the page behind it.
 *
 * The title's link is stretched over the card, so clicking anywhere that is not
 * itself a control opens that page; the plot and the chart/table switch sit
 * above it and keep their own behaviour.
 */
export function ChartCard({ title, subtitle, href, table, children, footer, className = '' }: ChartCardProps) {
  const t = useTranslations('admin.dashboard.chart');
  const [view, setView] = useState<'chart' | 'table'>('chart');

  return (
    <section className={`relative flex flex-col p-4 sm:p-5 ${CARD} transition-colors hover:border-gray-300 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold text-gray-900">
            <Link
              href={href}
              className="group inline-flex items-center gap-1 after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-rmc-green/40"
            >
              {title}
              <ArrowUpRight className="h-3.5 w-3.5 text-gray-300 transition-colors group-hover:text-gray-600 rtl:-scale-x-100" />
            </Link>
          </h3>
          <p className="mt-0.5 text-[11.5px] text-gray-400">{subtitle}</p>
        </div>

        <div className="relative z-10 inline-flex rounded-lg border border-gray-200 p-0.5 text-[11.5px] font-medium" role="group" aria-label={t('view')}>
          {(['chart', 'table'] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setView(option)}
              aria-pressed={view === option}
              className={`rounded-md px-2 py-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rmc-green/40 ${
                view === option ? 'bg-gray-100 text-gray-900' : 'text-gray-500 hover:text-gray-800'
              }`}
            >
              {option === 'chart' ? t('viewChart') : t('viewTable')}
            </button>
          ))}
        </div>
      </div>

      <div className="relative z-10 mt-4">
        {view === 'chart' ? (
          children
        ) : (
          <div className="max-h-[220px] overflow-y-auto rounded-lg border border-gray-100">
            <table className="w-full text-[12.5px]">
              <thead className="sticky top-0 bg-gray-50 text-gray-500">
                <tr>
                  <th scope="col" className="px-3 py-2 text-start font-medium">{table.head[0]}</th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">{table.head[1]}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {table.rows.map(([period, value]) => (
                  <tr key={period}>
                    <th scope="row" className="px-3 py-1.5 text-start font-normal text-gray-600">{period}</th>
                    <td className="px-3 py-1.5 text-end font-medium tabular-nums text-gray-900">{value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {footer && <div className="mt-4 border-t border-gray-100 pt-3">{footer}</div>}
    </section>
  );
}

/** A small labelled figure for a card's footer row. */
export function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-[11.5px] text-gray-400">{label}</dt>
      <dd className="mt-0.5 text-[14px] font-bold text-gray-900">{value}</dd>
    </div>
  );
}

// ── One service ───────────────────────────────────────────────────────────────

interface ServiceCardProps {
  locale: string;
  href: string;
  icon: LucideIcon;
  name: string;
  summary: ServiceSummary;
  outcomeLabels: OutcomeLabels;
}

/**
 * One service over the period: how many requests came in, how that compares,
 * the shape of the arrivals, where those requests stand now — and, apart from
 * the period, how many are waiting on staff this minute.
 */
export function ServiceCard({ locale, href, icon: Icon, name, summary, outcomeLabels }: ServiceCardProps) {
  const t = useTranslations('admin.dashboard');
  const waiting = summary.pending ?? 0;

  return (
    <Link href={href} className={`group flex flex-col p-4 ${CARD_LINK}`}>
      <div className="flex items-center gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rmc-green-light text-rmc-green">
          <Icon className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-gray-900">{name}</span>
        {waiting > 0 && (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-amber-800">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
            {t('services.waiting', { count: waiting })}
          </span>
        )}
      </div>

      <div className="mt-3.5 flex items-end justify-between gap-3">
        <p className="flex items-baseline gap-1.5">
          <span className="text-[24px] font-bold leading-none text-gray-900">{formatNumber(summary.received, locale)}</span>
          <span className="text-[12px] text-gray-500">{t('services.received')}</span>
        </p>
        <Sparkline values={summary.series} width={88} height={26} />
      </div>

      <p className="mt-2.5 flex items-center gap-1.5 text-[11.5px] text-gray-500">
        <Delta current={summary.received} previous={summary.previous} />
        {t('delta.vsPrevious')}
      </p>

      <OutcomeBar outcomes={summary.outcomes} labels={outcomeLabels} locale={locale} className="mt-3.5" />

      <p className="mt-2.5 flex items-center justify-between text-[11.5px] text-gray-400">
        {t('services.allTime', { count: formatNumber(summary.total, locale) })}
        <ArrowUpRight className="h-3.5 w-3.5 text-gray-300 transition-colors group-hover:text-gray-600 rtl:-scale-x-100" />
      </p>
    </Link>
  );
}

// ── Registers ─────────────────────────────────────────────────────────────────

export interface RegisterRow {
  key: string;
  href: string;
  icon: LucideIcon;
  label: string;
  total: number;
  added: number;
}

/** The standing records — people and places on file — and how each grew in the period. */
export function Registers({ locale, rows, className = '' }: { locale: string; rows: RegisterRow[]; className?: string }) {
  const t = useTranslations('admin.dashboard.registers');
  return (
    <section aria-labelledby="dashboard-registers" className={`flex flex-col p-4 sm:p-5 ${CARD} ${className}`}>
      <h3 id="dashboard-registers" className="text-[13px] font-semibold text-gray-900">{t('title')}</h3>
      <p className="mt-0.5 text-[11.5px] text-gray-400">{t('subtitle')}</p>
      {/* A full list is spread over the card's height; two rows pushed to opposite ends would not read as a list. */}
      <ul className={`-mx-2 mt-2 flex flex-1 flex-col ${rows.length >= 4 ? 'justify-between' : 'gap-1'}`}>
        {rows.map(({ key, href, icon: Icon, label, total, added }) => (
          <li key={key}>
            <Link
              href={href}
              className="group flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rmc-green/40"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-500">
                <Icon className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-gray-800">{label}</span>
                <span className="block truncate text-[11.5px] text-gray-400">
                  {added > 0 ? t('added', { count: formatNumber(added, locale) }) : t('noneAdded')}
                </span>
              </span>
              <span className="text-[16px] font-bold tabular-nums text-gray-900">{formatNumber(total, locale)}</span>
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-gray-300 transition-colors group-hover:text-gray-600 rtl:-scale-x-100" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ── System status ─────────────────────────────────────────────────────────────

/**
 * Whether the platform's own parts answer, asked of the health endpoint every
 * minute. Nothing here is assumed: before the first answer it says so.
 */
export function SystemStatus({ locale, health }: { locale: string; health: SystemHealth | null }) {
  const t = useTranslations('admin.dashboard');
  const parts = [
    { key: 'api', label: t('status.api'), ok: health?.api === 'ok' },
    { key: 'database', label: t('status.database'), ok: health?.database === 'ok' },
    { key: 'redis', label: t('status.redis'), ok: health?.redis === 'ok' },
  ];

  return (
    <section
      aria-labelledby="dashboard-system"
      className={`flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-[12px] sm:px-5 ${CARD}`}
    >
      <h2 id="dashboard-system" className="font-semibold text-gray-900">{t('systemStatus')}</h2>
      {health === null ? (
        <span className="text-gray-400">{t('system.checking')}</span>
      ) : (
        <>
          {parts.map(({ key, label, ok }) => (
            <span key={key} className="inline-flex items-center gap-1.5 text-gray-600">
              {ok ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 text-red-600" aria-hidden="true" />
              )}
              {label}
              <span className={`font-semibold ${ok ? 'text-gray-900' : 'text-red-700'}`}>
                {ok ? t('status.operational') : t('status.down')}
              </span>
            </span>
          ))}
          <span className="text-gray-400 sm:ms-auto">
            {health.latencyMs !== null
              ? t('system.checkedWithLatency', { when: relativeTime(health.checkedAt, locale), ms: health.latencyMs })
              : t('system.checked', { when: relativeTime(health.checkedAt, locale) })}
          </span>
        </>
      )}
    </section>
  );
}
