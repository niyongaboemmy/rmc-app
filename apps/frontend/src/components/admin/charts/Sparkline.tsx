import { CHART } from './chartTheme';

interface Props {
  values: number[];
  width?: number;
  height?: number;
  color?: string;
  /** The line drawn when the whole series is zero. Set it when the background is not white. */
  flatColor?: string;
  className?: string;
}

/**
 * The shape of a series, with no axis: enough to see whether a figure has been
 * rising, falling or flat. It sits next to the number it belongs to, so it is
 * decoration to a screen reader and carries no label of its own.
 */
export function Sparkline({ values, width = 96, height = 28, color = CHART.series, flatColor = CHART.baseline, className }: Props) {
  const pad = 3;
  const max = Math.max(0, ...values);
  const count = values.length;
  const x = (index: number) => (count <= 1 ? width - pad : pad + ((width - pad * 2) * index) / (count - 1));
  const y = (value: number) => (max > 0 ? pad + (height - pad * 2) * (1 - value / max) : height - pad);

  // Nothing in the whole period: a flat grey line reads as "quiet", where an
  // empty box reads as "broken".
  const flat = max === 0 || count === 0;
  const points = values.map((value, i) => `${x(i).toFixed(1)},${y(value).toFixed(1)}`).join(' ');

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      className={className}
      style={{ direction: 'ltr' }}
    >
      {flat ? (
        <line x1={pad} x2={width - pad} y1={height - pad} y2={height - pad} stroke={flatColor} strokeWidth={1.5} strokeLinecap="round" />
      ) : (
        <>
          {count > 1 && (
            <polyline points={points} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
          )}
          <circle cx={x(count - 1)} cy={y(values[count - 1])} r={2.5} fill={color} />
        </>
      )}
    </svg>
  );
}
