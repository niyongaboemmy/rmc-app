'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { OverviewRange } from '@/lib/adminOverviewApi';
import { CHART, bucketSpan, bucketTick, bucketTitle, niceTicks } from './chartTheme';
import { useElementWidth } from './useElementWidth';

interface Props {
  range: OverviewRange;
  /** One value per bucket of `range`, oldest first. */
  values: number[];
  /** A line with a light fill for a flow of events; columns for amounts per period. */
  variant: 'area' | 'bars';
  locale: string;
  height?: number;
  /** The value as a sentence fragment for the tooltip: "12 requests". */
  formatValue: (value: number) => string;
  /** The value as an axis tick: "1.2K". */
  formatTick: (value: number) => string;
  /** The page behind the chart, narrowed to the days given. */
  hrefFor: (span: { from: string; to: string }) => string;
  /** Accessible name of the link that covers the plot. */
  linkLabel: string;
  /** Tells the reader what a click does, under the tooltip's value. */
  hint: string;
  emptyLabel: string;
  /** What the picture shows, for screen readers. */
  summary: string;
}

const TOP = 10;
const BOTTOM = 24;
const RIGHT = 14;

/**
 * One series over the selected period.
 *
 * The plot is a link: hovering a day (or week, or month) shows its figure, and
 * a click opens the page that holds those records, already narrowed to those
 * days. With a keyboard, the arrow keys walk the buckets and Enter follows.
 */
export function TimeSeriesChart({
  range,
  values,
  variant,
  locale,
  height = 220,
  formatValue,
  formatTick,
  hrefFor,
  linkLabel,
  hint,
  emptyLabel,
  summary,
}: Props) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);

  const count = values.length;
  const max = Math.max(0, ...values);
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const tickLabels = ticks.map(formatTick);
  const left = Math.max(28, Math.max(...tickLabels.map((label) => label.length)) * 6.4 + 12);

  const plotWidth = Math.max(0, width - left - RIGHT);
  const plotHeight = height - TOP - BOTTOM;
  const step = count > 0 ? plotWidth / count : 0;
  const x = (index: number) => left + step * (index + 0.5);
  const y = (value: number) => TOP + plotHeight * (1 - value / top);
  const baseline = y(0);

  // As many axis labels as fit, counted back from the latest bucket so that the
  // most recent one — the one people look for — is always named.
  const labelEvery = Math.max(1, Math.ceil(count / Math.max(1, Math.floor(plotWidth / 58))));
  const crossesYears = range.from.slice(0, 4) !== range.to.slice(0, 4);

  const active = hover !== null && hover < count ? hover : null;
  const span = active !== null ? bucketSpan(range, active) : { from: range.from, to: range.to };

  const move = (clientX: number, target: HTMLElement) => {
    if (!step) return;
    const offset = clientX - target.getBoundingClientRect().left - left;
    setHover(Math.min(count - 1, Math.max(0, Math.floor(offset / step))));
  };

  const linePath = values.map((value, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(value).toFixed(1)}`).join(' ');
  const areaPath = count > 1 ? `${linePath} L${x(count - 1).toFixed(1)},${baseline} L${x(0).toFixed(1)},${baseline} Z` : '';
  const barWidth = Math.max(2, Math.min(24, step - 2, step * 0.72));

  /** A column whose top corners are rounded and whose foot sits square on the baseline. */
  const column = (index: number, value: number) => {
    const barTop = Math.min(y(value), baseline - 2);
    const start = x(index) - barWidth / 2;
    const radius = Math.min(4, barWidth / 2, baseline - barTop);
    return [
      `M${start.toFixed(1)},${baseline}`,
      `V${(barTop + radius).toFixed(1)}`,
      `Q${start.toFixed(1)},${barTop.toFixed(1)} ${(start + radius).toFixed(1)},${barTop.toFixed(1)}`,
      `H${(start + barWidth - radius).toFixed(1)}`,
      `Q${(start + barWidth).toFixed(1)},${barTop.toFixed(1)} ${(start + barWidth).toFixed(1)},${(barTop + radius).toFixed(1)}`,
      `V${baseline}`,
      'Z',
    ].join(' ');
  };

  const tooltipOnRight = active !== null && x(active) < width / 2;

  return (
    <div
      ref={ref}
      dir="ltr"
      className="relative select-none"
      style={{ height }}
      onPointerMove={(e) => move(e.clientX, e.currentTarget)}
      onPointerDown={(e) => move(e.clientX, e.currentTarget)}
      onPointerLeave={() => setHover(null)}
    >
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={summary} className="block overflow-visible">
          {ticks.map((tick, i) => (
            <g key={tick}>
              <line
                x1={left}
                x2={width - RIGHT}
                y1={y(tick)}
                y2={y(tick)}
                stroke={tick === 0 ? CHART.baseline : CHART.grid}
                strokeWidth={1}
                shapeRendering="crispEdges"
              />
              <text x={left - 8} y={y(tick)} dy="0.32em" textAnchor="end" fontSize={10.5} fill={CHART.axisText}>
                {tickLabels[i]}
              </text>
            </g>
          ))}

          {active !== null && variant === 'bars' && (
            <rect x={left + step * active} y={TOP} width={step} height={plotHeight} fill={CHART.hoverBand} />
          )}

          {max > 0 && variant === 'area' && (
            <>
              {areaPath && <path d={areaPath} fill={CHART.series} fillOpacity={0.1} />}
              {count > 1 && (
                <path
                  d={linePath}
                  fill="none"
                  stroke={CHART.series}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}
              {active !== null && (
                <line x1={x(active)} x2={x(active)} y1={TOP} y2={baseline} stroke={CHART.baseline} strokeWidth={1} />
              )}
              {/* The latest point is always marked; so is the one being read. */}
              {[count - 1, active].map((index, i) =>
                index === null || (i === 1 && index === count - 1) ? null : (
                  <circle
                    key={i}
                    cx={x(index)}
                    cy={y(values[index])}
                    r={4}
                    fill={CHART.series}
                    stroke={CHART.surface}
                    strokeWidth={2}
                  />
                ),
              )}
            </>
          )}

          {max > 0 &&
            variant === 'bars' &&
            values.map((value, i) => (value > 0 ? <path key={i} d={column(i, value)} fill={CHART.series} /> : null))}

          {range.buckets.map((bucket, i) =>
            (count - 1 - i) % labelEvery === 0 ? (
              <text
                key={bucket}
                x={i === count - 1 && step < 44 ? width - RIGHT : x(i)}
                y={height - 6}
                textAnchor={i === count - 1 && step < 44 ? 'end' : 'middle'}
                fontSize={10.5}
                fill={CHART.axisText}
              >
                {bucketTick(bucket, range.bucket, locale, crossesYears)}
              </text>
            ) : null,
          )}
        </svg>
      )}

      {max === 0 && width > 0 && (
        <p
          className="pointer-events-none absolute inset-x-0 text-center text-[12px] text-gray-400"
          style={{ top: TOP + plotHeight / 2 - 9, paddingLeft: left }}
        >
          {emptyLabel}
        </p>
      )}

      <Link
        href={hrefFor(span)}
        aria-label={linkLabel}
        className="absolute inset-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rmc-green/40"
        onFocus={() => setHover((current) => current ?? count - 1)}
        onBlur={() => setHover(null)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          setHover((current) => {
            const from = current ?? count - 1;
            return Math.min(count - 1, Math.max(0, from + (e.key === 'ArrowRight' ? 1 : -1)));
          });
        }}
      />

      {active !== null && (
        <div
          role="status"
          className="pointer-events-none absolute top-0 z-10 whitespace-nowrap rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 shadow-md"
          style={
            tooltipOnRight
              ? { left: Math.min(x(active) + 12, width - 8) }
              : { right: Math.min(width - x(active) + 12, width - 8) }
          }
        >
          <p className="text-[11px] text-gray-500">{bucketTitle(range, active, locale)}</p>
          <p className="text-[13px] font-bold text-gray-900">{formatValue(values[active])}</p>
          <p className="text-[10.5px] text-gray-400">{hint}</p>
        </div>
      )}
    </div>
  );
}
