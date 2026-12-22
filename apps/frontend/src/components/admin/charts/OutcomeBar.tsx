import { OUTCOME_KEYS, type OutcomeKey, type Outcomes } from '@/lib/adminOverviewApi';
import { OUTCOME_COLORS, formatNumber } from './chartTheme';

export type OutcomeLabels = Record<OutcomeKey, string>;

const total = (outcomes: Outcomes) => OUTCOME_KEYS.reduce((sum, key) => sum + outcomes[key], 0);
const share = (value: number, sum: number) => (sum > 0 ? Math.round((value / sum) * 100) : 0);

interface BarProps {
  outcomes: Outcomes;
  labels: OutcomeLabels;
  locale: string;
  /** `tall` is a chart in its own right; `thin` is a footnote under a figure. */
  size?: 'tall' | 'thin';
  className?: string;
}

/**
 * Where a set of requests stands, as one bar cut into the five outcomes.
 *
 * A bar rather than a ring: lengths on a shared baseline can be compared by
 * eye, and nine of them stack into a column that reads across services. The
 * segments keep `OUTCOME_KEYS` order, which is what keeps green and red apart.
 */
export function OutcomeBar({ outcomes, labels, locale, size = 'thin', className = '' }: BarProps) {
  const sum = total(outcomes);
  const description = OUTCOME_KEYS.filter((key) => outcomes[key] > 0)
    .map((key) => `${labels[key]}: ${formatNumber(outcomes[key], locale)}`)
    .join(', ');

  return (
    <div
      role="img"
      aria-label={description || undefined}
      aria-hidden={sum === 0 ? true : undefined}
      className={`flex w-full gap-[2px] overflow-hidden ${size === 'tall' ? 'h-8 rounded-md' : 'h-1.5 rounded-full'} ${
        sum === 0 ? 'bg-gray-100' : ''
      } ${className}`}
    >
      {OUTCOME_KEYS.map((key) =>
        outcomes[key] > 0 ? (
          <span
            key={key}
            title={`${labels[key]}: ${formatNumber(outcomes[key], locale)} (${share(outcomes[key], sum)}%)`}
            className="h-full min-w-[3px]"
            style={{ flexGrow: outcomes[key], flexBasis: 0, backgroundColor: OUTCOME_COLORS[key] }}
          />
        ) : null,
      )}
    </div>
  );
}

interface LegendProps {
  outcomes: Outcomes;
  labels: OutcomeLabels;
  locale: string;
}

/**
 * The same five outcomes as numbers. The bar is never the only place a count
 * is shown: amber is too light to be read off white by itself, and a colour is
 * no answer at all to someone who cannot tell it from its neighbour.
 */
export function OutcomeLegend({ outcomes, labels, locale }: LegendProps) {
  const sum = total(outcomes);
  return (
    <dl className="divide-y divide-gray-100">
      {OUTCOME_KEYS.map((key) => (
        <div key={key} className="flex items-center gap-2.5 py-2 text-[12.5px]">
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
            style={{ backgroundColor: OUTCOME_COLORS[key] }}
          />
          <dt className="min-w-0 flex-1 truncate text-gray-600">{labels[key]}</dt>
          <dd className="flex items-baseline gap-2 tabular-nums">
            <span className="font-bold text-gray-900">{formatNumber(outcomes[key], locale)}</span>
            <span className="w-9 text-end text-[11.5px] text-gray-400">{share(outcomes[key], sum)}%</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function sumOutcomes(list: Array<Outcomes | undefined>): Outcomes {
  const out: Outcomes = { awaiting: 0, inProgress: 0, approved: 0, other: 0, rejected: 0 };
  for (const outcomes of list) {
    if (!outcomes) continue;
    for (const key of OUTCOME_KEYS) out[key] += outcomes[key];
  }
  return out;
}
