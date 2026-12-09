import { useEffect, useRef, useState } from 'react';

// Column chart over time, stacked when there is more than one series. Plain SVG, no chart library.
//   points: [{ t, values: { [key]: number } }], oldest first
//   series: [{ key, label, color }]  (color: a CSS color, e.g. 'var(--series-1)')
// Hover or arrow keys show every series' value for that bucket.

const HEIGHT = 200;
const MARGIN = { top: 8, right: 8, bottom: 24, left: 44 };
const GAP = 2;        // surface gap between stacked segments
const RADIUS = 4;     // rounded data end
const MAX_BAR = 24;

const timeLabel = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const numberFormat = new Intl.NumberFormat('en');
const compactFormat = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

// Clean tick values from 0 up to at least max (about four steps).
function niceTicks(max) {
  if (max <= 0) return [0, 1];
  const rough = max / 4;
  const pow = 10 ** Math.floor(Math.log10(rough));
  // Counts are whole numbers, so the step is at least 1.
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= rough));
  const ticks = [];
  for (let v = 0; v < max + step; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}

// A rectangle whose top corners are rounded (the data end); the base stays square on the baseline.
function topRounded(x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

export default function ColumnChart({ points, series, label, bucketSeconds, formatValue = (v) => numberFormat.format(v) }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);

  const n = points.length;
  const plotW = Math.max(0, width - MARGIN.left - MARGIN.right);
  const plotH = HEIGHT - MARGIN.top - MARGIN.bottom;
  const totals = points.map((p) => series.reduce((sum, s) => sum + (p.values[s.key] || 0), 0));
  const ticks = niceTicks(Math.max(0, ...totals));
  const yMax = ticks[ticks.length - 1];
  const y = (v) => MARGIN.top + plotH - (v / yMax) * plotH;
  const band = n ? plotW / n : 0;
  const barW = Math.max(1, Math.min(MAX_BAR, band - GAP));
  const xOf = (i) => MARGIN.left + i * band + (band - barW) / 2;
  const tickEvery = Math.max(1, Math.round(120 / bucketSeconds)); // a time label every two minutes

  const onKeyDown = (e) => {
    if (e.key === 'ArrowLeft') setHover((h) => Math.max(0, (h ?? n) - 1));
    else if (e.key === 'ArrowRight') setHover((h) => Math.min(n - 1, (h ?? -1) + 1));
    else if (e.key === 'Escape') setHover(null);
    else return;
    e.preventDefault();
  };

  const hovered = hover === null ? null : points[hover];
  const tipLeft = hover === null ? 0 : Math.min(Math.max(xOf(hover) + barW / 2, 90), width - 90);

  return (
    <div className="chart" ref={ref}>
      {series.length > 1 && (
        <ul className="chart-legend">
          {series.map((s) => (
            <li key={s.key}><span className="legend-swatch" style={{ background: s.color }} />{s.label}</li>
          ))}
        </ul>
      )}
      {width > 0 && (
        <div className="chart-plot">
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            aria-label={`${label}. Use the left and right arrow keys to read each ${bucketSeconds}-second bucket.`}
            tabIndex={0}
            onKeyDown={onKeyDown}
            onBlur={() => setHover(null)}
            onPointerLeave={() => setHover(null)}
          >
            {ticks.map((v) => (
              <g key={v}>
                <line className={v === 0 ? 'chart-baseline' : 'chart-grid'} x1={MARGIN.left} x2={width - MARGIN.right} y1={y(v)} y2={y(v)} />
                <text className="chart-tick" x={MARGIN.left - 8} y={y(v)} dy="0.32em" textAnchor="end">
                  {v >= 10000 ? compactFormat.format(v) : numberFormat.format(v)}
                </text>
              </g>
            ))}

            {hover !== null && (
              <rect className="chart-hover-band" x={MARGIN.left + hover * band} y={MARGIN.top} width={band} height={plotH} />
            )}

            {points.map((p, i) => {
              let base = 0;
              const parts = series
                .map((s) => ({ s, v: p.values[s.key] || 0 }))
                .filter((part) => part.v > 0);
              return (
                <g key={p.t}>
                  {parts.map(({ s, v }, j) => {
                    const top = j === parts.length - 1;
                    const y0 = y(base);
                    base += v;
                    const y1 = y(base);
                    // Every segment but the top one leaves a gap above it, so neighbours stay apart.
                    const h = Math.max(1, y0 - y1 - (top ? 0 : GAP));
                    const yTop = y0 - h;
                    return top
                      ? <path key={s.key} d={topRounded(xOf(i), yTop, barW, h, RADIUS)} fill={s.color} />
                      : <rect key={s.key} x={xOf(i)} y={yTop} width={barW} height={h} fill={s.color} />;
                  })}
                  {i % tickEvery === 0 && (
                    <text className="chart-tick" x={xOf(i) + barW / 2} y={HEIGHT - 6} textAnchor="middle">{timeLabel(p.t)}</text>
                  )}
                </g>
              );
            })}

            {/* Hit areas: the whole column band, not just the painted bar */}
            {points.map((p, i) => (
              <rect
                key={`hit-${p.t}`}
                x={MARGIN.left + i * band}
                y={MARGIN.top}
                width={band}
                height={plotH}
                fill="transparent"
                onPointerEnter={() => setHover(i)}
              />
            ))}
          </svg>

          {hovered && (
            <div className="chart-tooltip" style={{ left: tipLeft }} role="status">
              <div className="chart-tooltip-time">
                {timeLabel(hovered.t)}
                {' – '}
                {new Date(new Date(hovered.t).getTime() + bucketSeconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </div>
              {series.map((s) => (
                <div key={s.key} className="chart-tooltip-row">
                  <span className="line-key" style={{ background: s.color }} />
                  <strong>{formatValue(hovered.values[s.key] || 0)}</strong>
                  {series.length > 1 && <span className="muted">{s.label}</span>}
                </div>
              ))}
              {series.length > 1 && (
                <div className="chart-tooltip-row chart-tooltip-total">
                  <strong>{formatValue(totals[hover])}</strong><span className="muted">Total</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
