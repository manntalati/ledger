// Hand-rolled SVG charts, following the dataviz mark specs:
// columns <= 24px with 4px rounded data-ends (square at the baseline), 2px lines,
// >= 8px markers with a 2px surface ring, hairline solid gridlines, dashed reference
// lines that carry their name + number, text in text tokens (never series color),
// and a tap/hover layer that reports the exact value.

import { useLayoutEffect, useRef, useState } from 'react';
import { fmt0, fmtCompact } from '../lib/money';

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(320);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth || 320);
    const ro = new ResizeObserver(() => setW(el.clientWidth || 320));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Round tick steps (1/2/5 × 10^n) so axes read $0 / $1K / $2K, not $0 / $1.3K / $2.5K. */
function niceTicks(rawMax: number, target = 3): number[] {
  if (rawMax <= 0) return [0, 5000, 10000];
  const rough = rawMax / target;
  const exp = Math.pow(10, Math.floor(Math.log10(rough)));
  const f = rough / exp;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * exp;
  const n = Math.ceil(rawMax / step);
  return Array.from({ length: n + 1 }, (_, i) => i * step);
}

/** Column path: square at the baseline, 4px rounded data-end. */
function colPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

export interface ColumnDatum {
  key: string;
  label: string;
  value: number;
  detail?: React.ReactNode;
}

export function ColumnChart({
  data,
  reference,
  height = 170,
  selected,
  onSelect,
  ariaLabel,
}: {
  data: ColumnDatum[];
  reference?: { value: number; label: string } | null;
  height?: number;
  selected: string | null;
  onSelect: (key: string) => void;
  ariaLabel: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const padL = 40;
  const padR = 4;
  const padT = 22;
  const padB = 22;
  const plotW = Math.max(10, width - padL - padR);
  const plotH = height - padT - padB;
  const ticks = niceTicks(Math.max(...data.map((d) => d.value), reference?.value ?? 0) * 1.08);
  const max = ticks[ticks.length - 1];
  const y = (v: number) => padT + plotH - (v / max) * plotH;
  const band = plotW / Math.max(1, data.length);
  const colW = Math.min(24, band * 0.62);
  const sel = data.find((d) => d.key === selected) ?? null;

  return (
    <div ref={ref}>
      <svg className="chart" width={width} height={height} role="img" aria-label={ariaLabel}>
        {ticks.map((t) => (
          <g key={t}>
            <line className={t === 0 ? 'baseline' : 'grid'} x1={padL} x2={width - padR} y1={y(t)} y2={y(t)} />
            <text x={padL - 6} y={y(t) + 4} textAnchor="end" className="num">
              {fmtCompact(t)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = padL + band * i + band / 2;
          const h = Math.max(d.value > 0 ? 2 : 0, (d.value / max) * plotH);
          const isSel = d.key === selected;
          return (
            <g key={d.key}>
              <path
                d={colPath(cx - colW / 2, y(0) - h, colW, h)}
                fill="var(--accent)"
                opacity={selected == null || isSel ? 1 : 0.38}
              />
              <text x={cx} y={height - 6} textAnchor="middle" style={isSel ? { fill: 'var(--text)', fontWeight: 600 } : undefined}>
                {d.label}
              </text>
              {isSel && d.value > 0 && (
                <text x={cx} y={y(0) - h - 6} textAnchor="middle" className="value-label num">
                  {fmtCompact(d.value)}
                </text>
              )}
              {/* hit target bigger than the mark */}
              <rect
                x={padL + band * i}
                y={padT - 10}
                width={band}
                height={plotH + padB + 10}
                fill="transparent"
                onClick={() => onSelect(d.key)}
                style={{ cursor: 'pointer' }}
              >
                <title>{`${d.label}: ${fmt0(d.value)}`}</title>
              </rect>
            </g>
          );
        })}
        {reference && reference.value > 0 && (
          <g pointerEvents="none">
            <line className="ref" x1={padL} x2={width - padR} y1={y(reference.value)} y2={y(reference.value)} />
            <text x={padL + 4} y={y(reference.value) - 5} textAnchor="start" className="ref-label">
              {reference.label} {fmtCompact(reference.value)}
            </text>
          </g>
        )}
      </svg>
      <div className="tooltip-line">
        {sel ? (
          sel.detail ?? (
            <>
              <b>{sel.label}</b> · {fmt0(sel.value)}
            </>
          )
        ) : (
          'Tap a column for details'
        )}
      </div>
    </div>
  );
}

export interface LinePoint {
  key: string;
  label: string;
  value: number;
}

export function LineChart({
  points,
  domain,
  height = 160,
  ariaLabel,
  format = (v: number) => String(v),
  bands = [],
}: {
  points: LinePoint[];
  domain: [number, number];
  height?: number;
  ariaLabel: string;
  format?: (v: number) => string;
  bands?: { value: number; label: string }[];
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [sel, setSel] = useState<number | null>(null);
  const padL = 34;
  const padR = 36;
  const padT = 14;
  const padB = 22;
  const plotW = Math.max(10, width - padL - padR);
  const plotH = height - padT - padB;
  const [lo, hi] = domain;
  const x = (i: number) => padL + (points.length <= 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);
  const y = (v: number) => padT + plotH - ((v - lo) / (hi - lo)) * plotH;
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.value)}`).join(' ');
  const last = points.length - 1;
  const active = sel ?? last;
  const labelEvery = Math.ceil(points.length / 6);

  const onPointer = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    const px = e.clientX - r.left;
    let best = 0;
    let bestD = Infinity;
    points.forEach((_, i) => {
      const dd = Math.abs(x(i) - px);
      if (dd < bestD) {
        bestD = dd;
        best = i;
      }
    });
    setSel(best);
  };

  return (
    <div ref={ref}>
      <svg
        className="chart"
        width={width}
        height={height}
        role="img"
        aria-label={ariaLabel}
        onPointerDown={onPointer}
        onPointerMove={(e) => e.buttons && onPointer(e)}
      >
        {bands
          .filter((b) => b.value > lo && b.value < hi)
          .map((b) => (
            <g key={b.value}>
              <line className="grid" x1={padL} x2={padL + plotW} y1={y(b.value)} y2={y(b.value)} />
              <text x={padL - 6} y={y(b.value) + 4} textAnchor="end" className="num">
                {b.value}
              </text>
              <text x={padL + plotW + 4} y={y(b.value) + 4} className="tiny" style={{ fontSize: 10 }}>
                {b.label}
              </text>
            </g>
          ))}
        {points.length > 1 && (
          <path d={d} fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        )}
        {points.length > 1 && active != null && (
          <line className="grid" x1={x(active)} x2={x(active)} y1={padT} y2={padT + plotH} />
        )}
        {points.map((p, i) => (
          <circle
            key={p.key}
            cx={x(i)}
            cy={y(p.value)}
            r={i === active ? 5 : 4}
            fill="var(--accent)"
            stroke="var(--surface)"
            strokeWidth={2}
          />
        ))}
        {points.map((p, i) =>
          i % labelEvery === 0 || i === last ? (
            <text key={p.key + 'l'} x={x(i)} y={height - 6} textAnchor="middle">
              {p.label}
            </text>
          ) : null,
        )}
        {points[active] && (
          <text
            x={x(active)}
            y={y(points[active].value) - 10}
            textAnchor={active === last && points.length > 1 ? 'end' : 'middle'}
            className="value-label num"
          >
            {format(points[active].value)}
          </text>
        )}
      </svg>
    </div>
  );
}

export interface ShareDatum {
  key: string;
  name: string;
  emoji?: string;
  color: string; // CSS color, e.g. var(--c3)
  value: number;
  darkInk?: boolean;
}

/** Tall segmented bar: one whole split into parts, share printed inside when it fits, legend below. */
export function ShareBar({ data, total, onPick }: { data: ShareDatum[]; total: number; onPick?: (key: string) => void }) {
  if (total <= 0) return null;
  return (
    <div>
      <div className="sharebar" role="img" aria-label={data.map((d) => `${d.name} ${Math.round((d.value / total) * 100)}%`).join(', ')}>
        {data
          .filter((d) => d.value > 0)
          .map((d) => {
            const share = d.value / total;
            return (
              <div
                key={d.key}
                className={`seg ${d.darkInk ? 'dark-ink' : ''}`}
                style={{ flexGrow: d.value, flexBasis: 0, background: d.color }}
                title={`${d.name}: ${fmt0(d.value)} (${Math.round(share * 100)}%)`}
              >
                {share >= 0.11 ? `${Math.round(share * 100)}%` : ''}
              </div>
            );
          })}
      </div>
      <div className="legend">
        {data.map((d) => (
          <button
            key={d.key}
            className="legend-row"
            style={{ ['--k' as string]: d.color, textAlign: 'left' }}
            onClick={() => onPick?.(d.key)}
          >
            <span className="key" />
            <span className="grow ellipsis">
              {d.emoji ? `${d.emoji} ` : ''}
              {d.name}
            </span>
            <span className="num" style={{ fontWeight: 600 }}>
              {fmt0(d.value)}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
