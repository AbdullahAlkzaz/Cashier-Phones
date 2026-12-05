import { useId, useState } from "react";
import { CHART_PALETTE, formatCount, niceAxisStep } from "./ui";
import { compactAmount } from "../lib/dashboardMath";

type Pt = [number, number];

function smooth(points: Pt[]): string {
  const first = points[0];
  if (!first) return "";
  let d = `M${first[0]} ${first[1]}`;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const mid = (a[0] + b[0]) / 2;
    d += ` C${mid} ${a[1]} ${mid} ${b[1]} ${b[0]} ${b[1]}`;
  }
  return d;
}

function EmptyChart({ text }: { text: string }) {
  return (
    <div role="status" data-testid="chart-empty" className="py-8 text-center text-xs text-slate-500">
      {text}
    </div>
  );
}

export type MiniSeries = {
  id: string;
  label: string;
  values: number[];
  color: string;
  dash?: string;
};

/** Small multi-series line chart sized for a ~250px card. The first series gets the filled area. */
export function MiniLineChart({
  series,
  labels,
  ariaLabel,
  emptyText,
}: {
  series: MiniSeries[];
  labels: string[];
  ariaLabel: string;
  emptyText: string;
}) {
  const uid = useId().replace(/:/g, "");
  const n = Math.max(0, ...series.map((s) => s.values.length));
  if (n < 2) return <EmptyChart text={emptyText} />;
  const W = 300,
    H = 150,
    L = 38,
    R = 8,
    T = 10,
    B = 22;
  const max = Math.max(0, ...series.flatMap((s) => s.values));
  const step = max > 0 ? niceAxisStep(max / 3) : 100;
  const hi = step * 3;
  const x = (i: number) => L + (i * (W - L - R)) / (n - 1);
  const y = (v: number) => T + (1 - v / hi) * (H - T - B);
  const ticks = [0, 1, 2, 3].map((i) => i * step);
  const labelAt = [...new Set([0, Math.floor((n - 1) / 2), n - 1])];
  const main = series[0]!;
  const mainPts: Pt[] = main.values.map((v, i): Pt => [x(i), y(v)]);
  const last = mainPts[mainPts.length - 1];
  const area = `${smooth(mainPts)} L${x(main.values.length - 1)} ${y(0)} L${x(0)} ${y(0)} Z`;
  return (
    <div dir="ltr" className="w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={ariaLabel}>
        <defs>
          <linearGradient id={`area-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={main.color} stopOpacity="0.22" />
            <stop offset="100%" stopColor={main.color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={L} x2={W - R} y1={y(tick)} y2={y(tick)} stroke={CHART_PALETTE.grid} />
            <text x={L - 6} y={y(tick) + 3} textAnchor="end" fontSize="10" fill={CHART_PALETTE.label}>
              {compactAmount(tick)}
            </text>
          </g>
        ))}
        <path d={area} fill={`url(#area-${uid})`} />
        {[...series].reverse().map((s) => (
          <path
            key={s.id}
            d={smooth(s.values.map((v, i): Pt => [x(i), y(v)]))}
            fill="none"
            stroke={s.color}
            strokeWidth="2"
            strokeDasharray={s.dash}
            strokeLinecap="round"
          />
        ))}
        {last && <circle cx={last[0]} cy={last[1]} r="3.5" fill="#fff" stroke={main.color} strokeWidth="2" />}
        {labelAt.map((i) => (
          <text
            key={i}
            x={x(i)}
            y={H - 6}
            textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}
            fontSize="10"
            fill={CHART_PALETTE.label}
          >
            {labels[i] ?? ""}
          </text>
        ))}
      </svg>
    </div>
  );
}

/** Axis-free trend line for the trend card. */
export function Sparkline({ values, ariaLabel }: { values: number[]; ariaLabel: string }) {
  const uid = useId().replace(/:/g, "");
  if (values.length < 2) return null;
  const W = 200,
    H = 56,
    P = 4;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const x = (i: number) => P + (i * (W - 2 * P)) / (values.length - 1);
  const y = (v: number) => P + (1 - (v - lo) / span) * (H - 2 * P);
  const pts: Pt[] = values.map((v, i): Pt => [x(i), y(v)]);
  const last = pts[pts.length - 1]!;
  const area = `${smooth(pts)} L${x(values.length - 1)} ${H - P} L${x(0)} ${H - P} Z`;
  return (
    <div dir="ltr" className="w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={ariaLabel}>
        <defs>
          <linearGradient id={`spark-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={CHART_PALETTE.primary} stopOpacity="0.2" />
            <stop offset="100%" stopColor={CHART_PALETTE.primary} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#spark-${uid})`} />
        <path d={smooth(pts)} fill="none" stroke={CHART_PALETTE.primary} strokeWidth="2" strokeLinecap="round" />
        <circle cx={last[0]} cy={last[1]} r="3.5" fill="#fff" stroke={CHART_PALETTE.primary} strokeWidth="2" />
      </svg>
    </div>
  );
}

export type DashBar = { label: string; title: string; value: number };

/** Daily bars: the peak is solid, the rest are light, a dashed line marks the average, hover shows a tooltip. */
export function HighlightBarChart({
  bars,
  formatValue,
  formatAxis = compactAmount,
  averageLabel,
  ariaLabel,
  emptyText,
}: {
  bars: DashBar[];
  formatValue: (value: number) => string;
  formatAxis?: (value: number) => string;
  averageLabel: string;
  ariaLabel: string;
  emptyText: string;
}) {
  const uid = useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  if (bars.length === 0) return <EmptyChart text={emptyText} />;
  const W = 720,
    H = 260,
    L = 40,
    R = 10,
    T = 18,
    B = 26;
  const innerH = H - T - B;
  const max = Math.max(0, ...bars.map((b) => b.value));
  const step = max > 0 ? niceAxisStep(max / 3) : 100;
  const hi = step * 3;
  const slot = (W - L - R) / bars.length;
  const bw = Math.min(22, slot * 0.62);
  const y = (v: number) => T + (1 - v / hi) * innerH;
  const avg = bars.reduce((sum, b) => sum + b.value, 0) / bars.length;
  const peak = max > 0 ? bars.findIndex((b) => b.value === max) : -1;
  const every = Math.max(1, Math.ceil(bars.length / 8));
  const hovered = hover === null ? undefined : bars[hover];
  return (
    <div dir="ltr" className="w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={ariaLabel}>
        <defs>
          <linearGradient id={`peak-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={CHART_PALETTE.primary} />
            <stop offset="100%" stopColor={CHART_PALETTE.secondary} />
          </linearGradient>
        </defs>
        {[0, 1, 2, 3].map((i) => (
          <g key={i}>
            <line x1={L} x2={W - R} y1={y(i * step)} y2={y(i * step)} stroke={CHART_PALETTE.grid} />
            <text x={L - 6} y={y(i * step) + 3} textAnchor="end" fontSize="10" fill={CHART_PALETTE.label}>
              {formatAxis(i * step)}
            </text>
          </g>
        ))}
        {bars.map((bar, i) => {
          const bx = L + slot * i + (slot - bw) / 2;
          return (
            <g
              key={bar.title}
              data-testid={`bar-${i}`}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
            >
              <rect x={L + slot * i} y={T} width={slot} height={innerH} fill="transparent" />
              <rect
                x={bx}
                y={y(bar.value)}
                width={bw}
                height={(bar.value / hi) * innerH}
                rx="6"
                fill={i === peak ? `url(#peak-${uid})` : hover === i ? "#C9D6F7" : "#E6ECFB"}
              />
              {i % every === 0 && (
                <text x={bx + bw / 2} y={H - 8} textAnchor="middle" fontSize="10" fill={CHART_PALETTE.label}>
                  {bar.label}
                </text>
              )}
            </g>
          );
        })}
        {max > 0 && (
          <g>
            <line
              x1={L}
              x2={W - R}
              y1={y(avg)}
              y2={y(avg)}
              stroke={CHART_PALETTE.primary}
              strokeDasharray="4 4"
            />
            <circle cx={L} cy={y(avg)} r="3.5" fill="#fff" stroke={CHART_PALETTE.primary} strokeWidth="2" />
            <text
              x={W - R}
              y={y(avg) - 6}
              textAnchor="end"
              fontSize="10"
              fill={CHART_PALETTE.primary}
              stroke="#fff"
              strokeWidth="4"
              strokeLinejoin="round"
              paintOrder="stroke"
            >
              {`${averageLabel} ${formatValue(avg)}`}
            </text>
          </g>
        )}
        {hovered &&
          hover !== null &&
          (() => {
            const cx = L + slot * hover + slot / 2;
            const tw = 128,
              th = 42;
            const tx = Math.min(Math.max(cx - tw / 2, L), W - R - tw);
            const ty = Math.max(2, y(hovered.value) - th - 8);
            return (
              <g pointerEvents="none">
                <rect x={tx} y={ty} width={tw} height={th} rx="8" fill="#0f1d35" />
                <text x={tx + tw / 2} y={ty + 16} textAnchor="middle" fontSize="10" fill="#C9D6F7">
                  {hovered.title}
                </text>
                <text x={tx + tw / 2} y={ty + 32} textAnchor="middle" fontSize="12" fontWeight="700" fill="#fff">
                  {formatValue(hovered.value)}
                </text>
              </g>
            );
          })()}
      </svg>
    </div>
  );
}

export function ProgressRow({ label, value, total }: { label: string; value: number; total: number }) {
  const pct = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-sm">
        <span className="text-slate-600">{label}</span>
        <span className="font-bold text-slate-900 ltr-num">{formatCount(value)}</span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={total}
        className="h-2 overflow-hidden rounded-full bg-brand-soft"
      >
        <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
