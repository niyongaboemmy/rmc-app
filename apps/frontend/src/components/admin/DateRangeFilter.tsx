'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { CalendarDays, Check, ChevronDown, X } from 'lucide-react';
import {
  ALL_TIME,
  DATE_RANGE_PRESETS,
  customRange,
  formatDay,
  formatRange,
  isAllTime,
  platformToday,
  presetRange,
  type DateRange,
  type DateRangePreset,
} from '@/lib/dateRange';

interface Props {
  value: DateRange;
  onChange: (range: DateRange) => void;
  /**
   * Offer "All time" and a clear button. Lists do. The dashboard, which
   * compares every figure with the period before, needs a range with two ends.
   */
  allowAll?: boolean;
  /** Which edge of the button the menu lines up with. */
  align?: 'start' | 'end';
  /** What the dates are of — "Submitted", "Donated" — read out with the control. */
  label?: string;
  /** Let days after today be picked, for things that are scheduled ahead. */
  allowFuture?: boolean;
  className?: string;
}

/**
 * The one date-range control of the admin panel.
 *
 * Presets first, as rows: nobody should have to work a calendar to ask for the
 * last 30 days. A custom range sits below them, behind a rule. Every list and
 * the dashboard use this same control, so a range means the same thing — and is
 * cut on the same days — wherever it is set.
 */
export function DateRangeFilter({
  value,
  onChange,
  allowAll = true,
  align = 'start',
  label,
  allowFuture = false,
  className = '',
}: Props) {
  const t = useTranslations('admin.dateRange');
  const { locale } = useParams<{ locale: string }>();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(value.from ?? '');
  const [to, setTo] = useState(value.to ?? '');
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const today = platformToday();

  // Opening shows the range in effect, not whatever was typed and abandoned last time.
  useEffect(() => {
    if (!open) return;
    setFrom(value.from ?? '');
    setTo(value.to ?? '');
  }, [open, value.from, value.to]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // On a phone the filter often sits low on the page, so the list would open below the fold.
  useEffect(() => {
    const el = panel.current;
    if (!open || !el?.scrollIntoView) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const reveal = () => el.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
    // The list grows in; measured part-way it is still shorter than it will end up.
    if (getComputedStyle(el).animationName === 'none') {
      reveal();
      return;
    }
    el.addEventListener('animationend', reveal, { once: true });
    return () => el.removeEventListener('animationend', reveal);
  }, [open]);

  const presets = DATE_RANGE_PRESETS.filter((p) => allowAll || p !== 'all');
  const active = !isAllTime(value);

  const summary = (() => {
    if (value.preset !== 'custom') return t(`presets.${value.preset}`);
    if (value.from && value.to) return formatRange(value, locale);
    if (value.from) return t('since', { date: formatDay(value.from, locale) });
    if (value.to) return t('until', { date: formatDay(value.to, locale) });
    return t('presets.all');
  })();

  const choose = (preset: DateRangePreset) => {
    onChange(presetRange(preset, today));
    setOpen(false);
  };

  // A range needs at least one end; the dashboard needs both.
  const canApply = allowAll ? !!(from || to) : !!(from && to);
  const apply = () => {
    if (!canApply) return;
    onChange(customRange(from || null, to || null));
    setOpen(false);
  };

  return (
    <div ref={root} className={`relative inline-flex ${className}`}>
      <div
        className={`inline-flex h-9 items-stretch rounded-lg border bg-white text-[13px] transition-colors ${
          active && allowAll
            ? 'border-rmc-green/40 text-rmc-green-dark'
            : 'border-gray-200 text-gray-700 hover:border-gray-300'
        }`}
      >
        <button
          ref={button}
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          title={label ? `${label}: ${summary}` : undefined}
          className="inline-flex items-center gap-2 rounded-lg ps-3 pe-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rmc-green/40"
        >
          <CalendarDays className={`h-4 w-4 shrink-0 ${active && allowAll ? 'text-rmc-green' : 'text-gray-400'}`} />
          <span className="sr-only">{label ?? t('label')}: </span>
          <span className="whitespace-nowrap font-medium">{summary}</span>
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </button>
        {active && allowAll && (
          <button
            type="button"
            onClick={() => onChange(ALL_TIME)}
            aria-label={t('clear')}
            title={t('clear')}
            className="inline-flex items-center rounded-e-lg border-s border-rmc-green/20 px-2 text-rmc-green/70 hover:bg-rmc-green-light/60 hover:text-rmc-green-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rmc-green/40"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {open && (
        <div
          ref={panel}
          id={menuId}
          role="dialog"
          aria-label={label ?? t('label')}
          className={`absolute top-full z-40 mt-1.5 w-64 max-w-[calc(100vw-2rem)] scroll-my-4 origin-top animate-dropdown-in rounded-xl border border-gray-200 bg-white py-1.5 shadow-lg ${
            align === 'end' ? 'end-0' : 'start-0'
          }`}
        >
          <ul>
            {presets.map((preset) => {
              const selected = value.preset === preset;
              return (
                <li key={preset}>
                  <button
                    type="button"
                    onClick={() => choose(preset)}
                    aria-pressed={selected}
                    className={`flex w-full items-center justify-between gap-3 px-3 py-1.5 text-start text-[13px] hover:bg-gray-50 focus-visible:bg-gray-50 focus-visible:outline-none ${
                      selected ? 'font-semibold text-gray-900' : 'text-gray-600'
                    }`}
                  >
                    {t(`presets.${preset}`)}
                    {selected && <Check className="h-4 w-4 shrink-0 text-rmc-green" strokeWidth={3} />}
                  </button>
                </li>
              );
            })}
          </ul>

          <form
            className="mt-1.5 border-t border-gray-100 px-3 pb-1.5 pt-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              apply();
            }}
          >
            <p className="mb-2 flex items-center justify-between text-[11.5px] font-semibold text-gray-500">
              {t('custom')}
              {value.preset === 'custom' && <Check className="h-4 w-4 text-rmc-green" strokeWidth={3} />}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="mb-1 block text-[11px] text-gray-500">{t('from')}</span>
                <input
                  type="date"
                  value={from}
                  max={to || (allowFuture ? undefined : today)}
                  onChange={(e) => setFrom(e.target.value)}
                  className="h-8 w-full rounded-md border border-gray-200 px-1.5 text-[12px] text-gray-700 focus:border-rmc-green focus:outline-none focus:ring-1 focus:ring-rmc-green/30"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] text-gray-500">{t('to')}</span>
                <input
                  type="date"
                  value={to}
                  min={from || undefined}
                  max={allowFuture ? undefined : today}
                  onChange={(e) => setTo(e.target.value)}
                  className="h-8 w-full rounded-md border border-gray-200 px-1.5 text-[12px] text-gray-700 focus:border-rmc-green focus:outline-none focus:ring-1 focus:ring-rmc-green/30"
                />
              </label>
            </div>
            <button
              type="submit"
              disabled={!canApply}
              className="mt-2.5 h-8 w-full rounded-md bg-rmc-green text-[12px] font-semibold text-white transition-colors hover:bg-rmc-green-dark disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400"
            >
              {t('apply')}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
