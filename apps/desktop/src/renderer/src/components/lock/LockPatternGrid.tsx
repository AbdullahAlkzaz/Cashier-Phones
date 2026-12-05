import { useId, useState, type PointerEvent as ReactPointerEvent } from "react";

/**
 * Dot numbering on the 3×3 grid, from top-right to bottom-left (the shop reads RTL):
 *
 *   1  2  3     1 = top-right, 3 = top-left
 *   4  5  6     7 = bottom-right, 9 = bottom-left
 *   7  8  9
 */
export function lockDotCenter(n: number): { x: number; y: number } {
  return { x: 3 - ((n - 1) % 3) - 0.5, y: Math.floor((n - 1) / 3) + 0.5 };
}

/** The dot under a pointer position, or null when the pointer is not close enough. */
export function lockDotAt(
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
  tolerance = 0.62,
): number | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const x = ((clientX - rect.left) / rect.width) * 3;
  const y = ((clientY - rect.top) / rect.height) * 3;
  let best: { n: number; distance: number } | null = null;
  for (let n = 1; n <= 9; n++) {
    const center = lockDotCenter(n);
    const distance = Math.hypot(center.x - x, center.y - y);
    if (distance <= tolerance && (!best || distance < best.distance)) best = { n, distance };
  }
  return best?.n ?? null;
}

/** "6 · 9 · 5 · 8" — the read order of a gesture as numbered chips. */
export function lockSequenceText(points: number[]): string {
  return points.join(" · ");
}

/** "1598" -> "1-5-9-8": keep digits 1..9, drop repeats, cap at 9 dots. */
export function lockDigitsToPattern(text: string): string {
  const seen = new Set<number>();
  const points: number[] = [];
  for (const ch of text) {
    const n = Number(ch);
    if (!Number.isInteger(n) || n < 1 || n > 9 || seen.has(n)) continue;
    seen.add(n);
    points.push(n);
    if (points.length === 9) break;
  }
  return points.join("-");
}

/**
 * The 3×3 grid itself: drawn path + dots. `interactive` turns pointer moves into dot hits
 * (mouse and touch); without it the same grid is a static picture with arrows and numbers.
 */
export function LockPatternGrid({
  points,
  onPoint,
  interactive = false,
  showAllNumbers = false,
  withArrows = false,
  label,
  className = "",
}: {
  points: number[];
  onPoint?: (dot: number) => void;
  interactive?: boolean;
  showAllNumbers?: boolean;
  withArrows?: boolean;
  label: string;
  className?: string;
}) {
  const markerId = `lock-arrow-${useId().replace(/[:]/g, "")}`;
  const [drawing, setDrawing] = useState(false);
  const selected = new Set(points);
  const hit = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!onPoint) return;
    const dot = lockDotAt(
      event.currentTarget.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );
    if (dot !== null) onPoint(dot);
  };
  return (
    <svg
      viewBox="0 0 3 3"
      role={interactive ? "application" : "img"}
      aria-label={label}
      data-testid="lock-pattern-grid"
      className={`h-44 w-44 select-none rounded-xl border border-slate-200 bg-white ${
        interactive ? "cursor-crosshair touch-none" : ""
      } ${className}`}
      onPointerDown={(event) => {
        if (!interactive) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        setDrawing(true);
        hit(event);
      }}
      onPointerMove={(event) => {
        if (interactive && drawing) hit(event);
      }}
      onPointerUp={() => setDrawing(false)}
      onPointerCancel={() => setDrawing(false)}
      onPointerLeave={() => setDrawing(false)}
    >
      {withArrows && (
        <defs>
          <marker
            id={markerId}
            viewBox="0 0 10 10"
            refX="7"
            refY="5"
            markerWidth="4"
            markerHeight="4"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#2f55d4" />
          </marker>
        </defs>
      )}
      {points.slice(1).map((dot, index) => {
        const from = lockDotCenter(points[index]!);
        const to = lockDotCenter(dot);
        return (
          <line
            key={`${points[index]}-${dot}`}
            x1={from.x}
            y1={from.y}
            x2={to.x}
            y2={to.y}
            stroke="#2f55d4"
            strokeWidth={0.06}
            strokeLinecap="round"
            markerEnd={withArrows ? `url(#${markerId})` : undefined}
          />
        );
      })}
      {Array.from({ length: 9 }, (_, index) => index + 1).map((dot) => {
        const center = lockDotCenter(dot);
        const on = selected.has(dot);
        return (
          <g key={dot}>
            <circle
              cx={center.x}
              cy={center.y}
              r={on ? 0.17 : 0.13}
              fill={on ? "#2f55d4" : "#fff"}
              stroke={on ? "#2f55d4" : "#94a3b8"}
              strokeWidth={0.04}
            />
            {(on || showAllNumbers) && (
              <text
                x={center.x}
                y={center.y}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={on ? 0.22 : 0.17}
                fill={on ? "#fff" : "#64748b"}
              >
                {dot}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
