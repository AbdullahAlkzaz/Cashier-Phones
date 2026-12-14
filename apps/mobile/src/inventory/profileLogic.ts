import { formatMoney } from "@cashier/shared";
import type {
  ProductPriceChange,
  ProductProfileProduct,
  ProductPurchaseRow,
  ProductSaleRow,
} from "../lib/api";

export type ProfileTab = "movements" | "sales" | "purchases" | "prices";

/** Icons are deliberately absent: the mobile tabs are a text-only segmented bar. */
export const PROFILE_TABS: Array<{ key: ProfileTab; label: string; costOnly?: boolean }> = [
  { key: "movements", label: "الحركات" },
  { key: "sales", label: "المبيعات" },
  { key: "purchases", label: "المشتريات", costOnly: true },
  { key: "prices", label: "تغيرات السعر" },
];

export function visibleProfileTabs(canViewCost: boolean) {
  return PROFILE_TABS.filter((tab) => !tab.costOnly || canViewCost);
}

const TYPE_LABELS: Record<string, string> = {
  accessory: "إكسسوار",
  spare_part: "قطعة غيار",
};

/** The database allows exactly `accessory` and `spare_part`; keep unknown values readable. */
export function productTypeLabel(type: string): string {
  return TYPE_LABELS[type] ?? type;
}

export function stockBadge(
  balance: number,
  minQty: number,
): { label: string; tone: "out" | "low" | "available" } {
  if (balance <= 0) return { label: "نفد", tone: "out" };
  if (balance <= Math.max(0, minQty)) return { label: "منخفض", tone: "low" };
  return { label: "متوفر", tone: "available" };
}

export function movementReasonLabel(reason: string): string {
  const map: Record<string, string> = {
    purchase: "شراء",
    sale: "بيع",
    purchase_void: "إلغاء شراء",
    sale_void: "إلغاء بيع",
    sale_return: "مرتجع بيع",
    purchase_return: "مرتجع شراء",
    repair_use: "استخدام في صيانة",
    adjustment: "تسوية",
    stocktake: "جرد",
    import_opening: "رصيد افتتاحي (استيراد)",
    opening_balance: "رصيد افتتاحي",
    import_reversal: "عكس استيراد",
  };
  return map[reason] ?? reason;
}

export function movementDocLabel(move: {
  reason: string;
  ref_type?: string | null;
  invoice_number?: number | null;
  original_invoice_number?: number | null;
}): string | null {
  const n = move.invoice_number;
  if (!n) return null;
  const reason = move.reason;
  const ref = move.ref_type ?? "";
  const kind =
    reason === "purchase_return" || ref === "purchase_return"
      ? "مرتجع شراء"
      : reason === "sale_return" || ref === "sales_return"
        ? "مرتجع بيع"
        : reason === "purchase" || ref === "purchase" || ref === "purchase_void"
          ? "شراء"
          : "بيع";
  return `${kind} #${n}`;
}

export function movementOriginalLabel(move: { original_invoice_number?: number | null }): string | null {
  return move.original_invoice_number ? `من فاتورة #${move.original_invoice_number}` : null;
}

/** Prefix so "+3" / "-1" keep their sign on the correct side inside an RTL line. */
const LRM = "\u200E";

export function signedQty(qty: number): string {
  if (qty > 0) return `${LRM}+${qty}`;
  return `${LRM}${qty}`;
}

export function firstSeenAt(product: ProductProfileProduct, movementDates: string[]): string | null {
  if (product.created_at) return product.created_at;
  const sorted = [...movementDates].sort();
  return sorted[0] ?? null;
}

export function lastPurchaseLabel(
  purchases: ProductPurchaseRow[],
): { name: string; unitCost: number } | null {
  const live = [...purchases].reverse().find((p) => p.status !== "void");
  if (!live) return null;
  return { name: live.supplier_name?.trim() || "مورد غير معروف", unitCost: live.unit_cost };
}

export function lastSaleLabel(
  sales: ProductSaleRow[],
): { invoiceDate: string; unitPrice: number } | null {
  const live = [...sales].reverse().find((s) => s.status !== "void");
  if (!live) return null;
  return { invoiceDate: live.invoice_date, unitPrice: live.unit_price };
}

export function monthSales(
  sales: ProductSaleRow[],
  nowMs = Date.now(),
): { qty: number; revenue: number } {
  const cutoff = nowMs - 30 * 86400000;
  let qty = 0;
  let revenue = 0;
  for (const sale of sales) {
    if (sale.status === "void") continue;
    const t = Date.parse(isoish(sale.invoice_date));
    if (Number.isNaN(t) || t < cutoff) continue;
    qty += sale.qty;
    revenue += sale.qty * sale.unit_price;
  }
  return { qty, revenue };
}

export function marginPiasters(
  product: Pick<ProductProfileProduct, "sale_price" | "cost_price">,
): number {
  return (product.sale_price ?? 0) - (product.cost_price ?? 0);
}

export function marginPercent(
  product: Pick<ProductProfileProduct, "sale_price" | "cost_price">,
): number | null {
  const sale = product.sale_price ?? 0;
  if (sale <= 0) return null;
  return Math.round(((sale - (product.cost_price ?? 0)) * 100) / sale);
}

function isoish(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value}T00:00:00Z`;
  return /[Zz]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`;
}

function parsedTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const time = Date.parse(isoish(value));
  return Number.isNaN(time) ? null : time;
}

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

/**
 * Money for this screen only: whole pounds lose ".00" like the desktop `<Money />`.
 * The shared `formatEGP` is intentionally untouched because other screens rely on it.
 */
export function formatProfileMoney(piasters: number | null | undefined): string {
  if (piasters === null || piasters === undefined) return "—";
  const text = formatMoney(piasters).replace(/\.00$/, "");
  return `${text}\u00a0ج.م`;
}

const AR_MONTHS = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
] as const;

const dateFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "Africa/Cairo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const timeFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "Africa/Cairo",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

const dayKeyFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Cairo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function part(parts: Intl.DateTimeFormatPart[], type: string): string {
  return parts.find((item) => item.type === type)?.value ?? "";
}

function monthName(month: number): string {
  return AR_MONTHS[month - 1] ?? "";
}

/** "2026-11-30" -> "30 نوفمبر 2026" (Western digits, Arabic month, Cairo day). */
export function formatProfileDate(value: string | null | undefined): string {
  if (!value) return "—";
  const time = parsedTime(value);
  if (time === null) return value.slice(0, 10);
  const parts = dateFmt.formatToParts(new Date(time));
  return `${Number(part(parts, "day"))} ${monthName(Number(part(parts, "month")))} ${part(parts, "year")}`;
}

/** Stored UTC timestamp -> "18 نوفمبر · 3:45 م" in Africa/Cairo. */
export function formatProfileDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const time = parsedTime(value);
  if (time === null) return value.slice(0, 16).replace("T", " ");
  const date = dateFmt.formatToParts(new Date(time));
  const clock = timeFmt.formatToParts(new Date(time));
  const period = part(clock, "dayPeriod").toLowerCase().startsWith("a") ? "ص" : "م";
  return `${Number(part(date, "day"))} ${monthName(Number(part(date, "month")))} · ${part(clock, "hour")}:${part(clock, "minute")} ${period}`;
}

function formatAxisDate(time: number): string {
  const parts = dateFmt.formatToParts(new Date(time));
  return `${Number(part(parts, "day"))} ${monthName(Number(part(parts, "month")))}`;
}

function formatAxisHour(time: number): string {
  const parts = timeFmt.formatToParts(new Date(time));
  const period = part(parts, "dayPeriod").toLowerCase().startsWith("a") ? "ص" : "م";
  return `${part(parts, "hour")}:${part(parts, "minute")} ${period}`;
}

/** Axis numbers only: no currency suffix so they fit the narrow 46dp gutter. */
export function formatAxisValue(piasters: number): string {
  return formatMoney(Math.round(piasters)).replace(/\.00$/, "");
}

/* ------------------------------------------------------------------ */
/* Price journey data                                                  */
/* ------------------------------------------------------------------ */

export type PricePoint = { at: string; value: number; kind: "cost" | "listed" | "actual" };

export function buildPricePoints(input: {
  purchases: ProductPurchaseRow[];
  sales: ProductSaleRow[];
  price_changes: ProductPriceChange[];
  canViewCost: boolean;
}): PricePoint[] {
  const points: PricePoint[] = [];
  if (input.canViewCost) {
    for (const purchase of input.purchases) {
      if (purchase.status === "void") continue;
      points.push({ at: purchase.invoice_date, value: purchase.unit_cost, kind: "cost" });
    }
  }
  for (const change of input.price_changes) {
    const value = asNum(change.after?.sale_price);
    if (value !== null) points.push({ at: change.at, value, kind: "listed" });
  }
  for (const sale of input.sales) {
    if (sale.status === "void") continue;
    points.push({ at: sale.invoice_date, value: sale.unit_price, kind: "actual" });
  }
  return points.sort((a, b) => a.at.localeCompare(b.at));
}

function asNum(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function filterPoints(points: PricePoint[], period: "week" | "month" | "all"): PricePoint[] {
  if (period === "all" || points.length === 0) return points;
  const lastTime = lastPointTime(points);
  if (lastTime === null) return points;
  const windowMs = (period === "week" ? 7 : 30) * 86400000;
  return points.filter((point) => {
    const time = Date.parse(isoish(point.at));
    return !Number.isNaN(time) && time >= lastTime - windowMs;
  });
}

/** The period is measured from the newest point, never from the device clock. */
export function lastPointTime(points: PricePoint[]): number | null {
  let latest: number | null = null;
  for (const point of points) {
    const time = Date.parse(isoish(point.at));
    if (Number.isNaN(time)) continue;
    if (latest === null || time > latest) latest = time;
  }
  return latest;
}

export function priceSummary(
  points: PricePoint[],
): { highest: number; lowest: number; latest: number } | null {
  if (points.length === 0) return null;
  let highest = -Infinity;
  let lowest = Infinity;
  let latest = points[points.length - 1]!.value;
  let latestTime = -Infinity;
  for (const point of points) {
    if (point.value > highest) highest = point.value;
    if (point.value < lowest) lowest = point.value;
    const time = Date.parse(isoish(point.at));
    if (!Number.isNaN(time) && time >= latestTime) {
      latestTime = time;
      latest = point.value;
    }
  }
  return { highest, lowest, latest };
}

/* ------------------------------------------------------------------ */
/* Chart geometry (pure; the screen only positions Views)              */
/* ------------------------------------------------------------------ */

export const CHART_HEIGHT = 220;
export const CHART_PADDING = { left: 46, right: 10, top: 12, bottom: 28 } as const;

/** Round axis steps to 1 / 2 / 5 × 10ⁿ so labels read 0, 50, 100, 150. */
export function niceChartStep(range: number): number {
  const raw = Math.abs(range) > 0 ? range : 1;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const normalized = raw / magnitude;
  const multiple = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return multiple * magnitude;
}

export interface ChartDot {
  x: number;
  y: number;
  size: number;
}

export interface ChartSegment {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ChartDateLabel {
  label: string;
  /** Left edge of the fixed-width label box, already centred and clamped to the chart. */
  x: number;
}

/** Width of one x-axis label box; shared by geometry, tests and the chart component. */
export const CHART_LABEL_WIDTH = 64;

export interface ChartGeometry {
  width: number;
  height: number;
  plot: { left: number; top: number; width: number; height: number };
  yTicks: Array<{ value: number; y: number }>;
  xLabels: ChartDateLabel[];
  listedSegments: ChartSegment[];
  costDots: ChartDot[];
  actualDots: ChartDot[];
  highest: number;
  lowest: number;
  latest: number;
}

/**
 * Time-proportional chart: oldest point on the left, y from 0, gridlines at nice steps.
 * Returns null when there are fewer than two usable points (the screen shows the empty state).
 */
export function buildChartGeometry(
  points: PricePoint[],
  width: number,
  height = CHART_HEIGHT,
): ChartGeometry | null {
  if (!Number.isFinite(width) || width <= 0) return null;

  const timed: Array<PricePoint & { t: number }> = [];
  for (const point of points) {
    const time = Date.parse(isoish(point.at));
    if (Number.isNaN(time)) continue;
    timed.push({ ...point, t: time });
  }
  timed.sort((a, b) => a.t - b.t);
  if (timed.length < 2) return null;

  const sameDay = new Set(timed.map((point) => dayKeyFmt.format(new Date(point.t)))).size <= 1;

  let tMin = timed[0]!.t;
  let tMax = timed[timed.length - 1]!.t;
  if (tMin === tMax) {
    const pad = sameDay ? 3600000 : 86400000;
    tMin -= pad;
    tMax += pad;
  } else {
    const pad = (tMax - tMin) * 0.05;
    tMin -= pad;
    tMax += pad;
  }

  let valueMax = 0;
  for (const point of timed) if (point.value > valueMax) valueMax = point.value;
  const step = Math.max(1, niceChartStep(Math.max(valueMax, 1) / 3));
  const tickCount = Math.max(2, Math.ceil(Math.max(valueMax, 1) / step));
  const high = tickCount * step;

  const left = CHART_PADDING.left;
  const top = CHART_PADDING.top;
  const plotWidth = Math.max(20, width - CHART_PADDING.left - CHART_PADDING.right);
  const plotHeight = Math.max(20, height - CHART_PADDING.top - CHART_PADDING.bottom);

  const x = (time: number) => left + ((time - tMin) / (tMax - tMin)) * plotWidth;
  const y = (value: number) => top + (1 - value / high) * plotHeight;

  const yTicks: Array<{ value: number; y: number }> = [];
  for (let index = 0; index <= tickCount; index += 1) {
    const value = index * step;
    yTicks.push({ value, y: y(value) });
  }

  const labelFor = (time: number) => (sameDay ? formatAxisHour(time) : formatAxisDate(time));
  const first = timed[0]!;
  const last = timed[timed.length - 1]!;
  const middle = timed[Math.floor((timed.length - 1) / 2)]!;
  const startX = x(first.t);
  const endX = x(last.t);
  const startLabel = labelFor(first.t);
  const endLabel = labelFor(last.t);

  // Every label sits centred in its own CLAMPED box, so no alignment can mirror in RTL
  // and two boxes can never overlap: start/end need 2× width, middle needs 1.5× on each side.
  const maxLeft = Math.max(0, width - CHART_LABEL_WIDTH);
  const clampLeft = (value: number) => Math.min(maxLeft, Math.max(0, value));
  const place = (time: number): ChartDateLabel => ({
    label: labelFor(time),
    x: clampLeft(x(time) - CHART_LABEL_WIDTH / 2),
  });
  const xLabels: ChartDateLabel[] = [place(first.t)];
  const endFits = endX - startX >= CHART_LABEL_WIDTH * 2;
  if (endFits && endLabel !== startLabel) {
    const midX = x(middle.t);
    const middleLabel = place(middle.t);
    const midLabel = middleLabel.label;
    if (
      midLabel !== startLabel &&
      midLabel !== endLabel &&
      midX - startX >= CHART_LABEL_WIDTH * 1.5 &&
      endX - midX >= CHART_LABEL_WIDTH * 1.5
    ) {
      xLabels.push(middleLabel);
    }
    xLabels.push(place(last.t));
  }

  const listedSegments: ChartSegment[] = [];
  const listed = timed.filter((point) => point.kind === "listed");
  for (let index = 1; index < listed.length; index += 1) {
    const previous = listed[index - 1]!;
    const current = listed[index]!;
    const x0 = x(previous.t);
    const y0 = y(previous.value);
    const x1 = x(current.t);
    const y1 = y(current.value);
    if (x1 > x0) {
      listedSegments.push({ x: x0, y: y0 - 1, width: x1 - x0, height: 2 });
    }
    if (Math.abs(y1 - y0) > 0.5) {
      listedSegments.push({
        x: x1 - 1,
        y: Math.min(y0, y1),
        width: 2,
        height: Math.abs(y1 - y0),
      });
    }
  }

  const dot = (point: PricePoint & { t: number }, size: number): ChartDot => ({
    x: x(point.t),
    y: y(point.value),
    size,
  });

  let highest = -Infinity;
  let lowest = Infinity;
  for (const point of timed) {
    if (point.value > highest) highest = point.value;
    if (point.value < lowest) lowest = point.value;
  }

  return {
    width,
    height,
    plot: { left, top, width: plotWidth, height: plotHeight },
    yTicks,
    xLabels,
    listedSegments,
    costDots: timed.filter((point) => point.kind === "cost").map((point) => dot(point, 8)),
    actualDots: timed.filter((point) => point.kind === "actual").map((point) => dot(point, 6)),
    highest,
    lowest,
    latest: last.value,
  };
}

/* ------------------------------------------------------------------ */
/* Tab rows                                                            */
/* ------------------------------------------------------------------ */

export type PurchaseRowWithDiff = ProductPurchaseRow & { diff: number | null };

/** Compare each purchase with the previous live purchase, then show newest first. */
export function purchaseRowsWithDiff(purchases: ProductPurchaseRow[]): PurchaseRowWithDiff[] {
  let previousCost: number | null = null;
  const rows = purchases.map((purchase) => {
    const diff =
      previousCost === null || purchase.status === "void" ? null : purchase.unit_cost - previousCost;
    if (purchase.status !== "void") previousCost = purchase.unit_cost;
    return { ...purchase, diff };
  });
  return rows.reverse();
}

export function purchaseComparison(diff: number | null): {
  text: string;
  tone: "none" | "same" | "up" | "down";
} {
  if (diff === null) return { text: "—", tone: "none" };
  if (diff === 0) return { text: "بدون تغيير", tone: "same" };
  if (diff > 0) return { text: `▲ أغلى بـ ${formatProfileMoney(diff)}`, tone: "up" };
  return { text: `▼ أرخص بـ ${formatProfileMoney(-diff)}`, tone: "down" };
}

export function priceChangeKind(action: string): string {
  return action === "product.price_set" ? "تسعير أولي" : "تعديل";
}

/** "120 ج.م ← 130 ج.م" (or a single value when there is no real change). */
export function priceChangeText(before: unknown, after: unknown): string {
  const from = asNum(before);
  const to = asNum(after);
  if (to === null) return "—";
  if (from === null || from === to) return formatProfileMoney(to);
  return `${formatProfileMoney(from)} ← ${formatProfileMoney(to)}`;
}
