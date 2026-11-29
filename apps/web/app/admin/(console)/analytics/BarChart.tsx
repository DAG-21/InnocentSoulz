import { barHeights, niceMax } from '../../../../lib/admin/analytics';

export interface BarPoint {
  label: string; // x value, e.g. an ISO date
  value: number;
}

const W = 360;
const H = 180;
const M = { top: 8, right: 8, bottom: 34, left: 34 };

/**
 * Inline SVG bar chart (no chart dependency). Always paired with a text alternative: role="img" with a summary,
 * and callers render a table of the same data. Axes are labelled; bars use the accent colour on white.
 */
export function BarChart({ title, points, yLabel, xLabel }: { title: string; points: BarPoint[]; yLabel: string; xLabel: string }) {
  const plotW = W - M.left - M.right;
  const plotH = H - M.top - M.bottom;
  const max = niceMax(Math.max(0, ...points.map((p) => p.value)));
  const heights = barHeights(
    points.map((p) => p.value),
    plotH,
    max,
  );
  const slot = points.length > 0 ? plotW / points.length : plotW;
  const barW = Math.max(1, slot * 0.78);
  const total = points.reduce((s, p) => s + p.value, 0);
  const first = points[0]?.label ?? '';
  const last = points[points.length - 1]?.label ?? '';
  const ticks = [0, max / 2, max].filter((t, i, a) => a.indexOf(t) === i);
  return (
    <svg
      className="chart"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`${title}: ${total} in total over ${points.length} days, from ${first} to ${last}, highest axis value ${max}`}
    >
      {ticks.map((t) => {
        const y = M.top + plotH - (t / max) * plotH;
        return (
          <g key={t}>
            <line x1={M.left} x2={W - M.right} y1={y} y2={y} className="chart-grid" />
            <text x={M.left - 4} y={y + 4} textAnchor="end" className="chart-text">
              {Number.isInteger(t) ? t : t.toFixed(1)}
            </text>
          </g>
        );
      })}
      {points.map((p, i) => (
        <rect
          key={p.label}
          x={M.left + i * slot + (slot - barW) / 2}
          y={M.top + plotH - heights[i]!}
          width={barW}
          height={heights[i]}
          className="chart-bar"
        >
          <title>{`${p.label}: ${p.value}`}</title>
        </rect>
      ))}
      <text x={M.left} y={H - 18} className="chart-text">
        {first}
      </text>
      <text x={W - M.right} y={H - 18} textAnchor="end" className="chart-text">
        {last}
      </text>
      <text x={M.left + plotW / 2} y={H - 4} textAnchor="middle" className="chart-text">
        {xLabel}
      </text>
      <text transform={`translate(10 ${M.top + plotH / 2}) rotate(-90)`} textAnchor="middle" className="chart-text">
        {yLabel}
      </text>
    </svg>
  );
}
