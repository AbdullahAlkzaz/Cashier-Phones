import type { ProductPriceChange, ProductProfileProduct, ProductPurchaseRow, ProductSaleRow } from "../lib/api";

export type ProfileTab = "movements" | "sales" | "purchases" | "prices";

export const PROFILE_TABS: Array<{ key: ProfileTab; label: string; icon: string; costOnly?: boolean }> = [
  { key: "movements", label: "الحركات", icon: "arrow-left-right" },
  { key: "sales", label: "المبيعات", icon: "receipt-text" },
  { key: "purchases", label: "المشتريات", icon: "shopping-cart", costOnly: true },
  { key: "prices", label: "تغيرات السعر", icon: "tag" },
];

export function visibleProfileTabs(canViewCost: boolean) {
  return PROFILE_TABS.filter((tab) => !tab.costOnly || canViewCost);
}

export function productTypeLabel(type: string): string {
  return type === "spare_part" ? "قطع غيار" : "إكسسوار";
}

export function stockBadge(balance: number, minQty: number): { label: string; tone: "out" | "low" | "available" } {
  if (balance <= 0) return { label: "نفد", tone: "out" };
  if (balance <= Math.max(0, minQty)) return { label: "منخفض", tone: "low" };
  return { label: "متاح", tone: "available" };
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

export function movementDocLabel(move: { reason: string; ref_type?: string | null; invoice_number?: number | null; original_invoice_number?: number | null }): string | null {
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

export function isMoneyIn(move: { qty_change: number }): boolean {
  return move.qty_change > 0;
}

export function signedQty(qty: number): string {
  if (qty > 0) return `+${qty}`;
  return String(qty);
}

export function firstSeenAt(product: ProductProfileProduct, movementDates: string[]): string | null {
  if (product.created_at) return product.created_at;
  const sorted = [...movementDates].sort();
  return sorted[0] ?? null;
}

export function lastPurchaseLabel(purchases: ProductPurchaseRow[]): { name: string; unitCost: number } | null {
  const live = [...purchases].reverse().find((p) => p.status !== "void");
  if (!live) return null;
  return { name: live.supplier_name?.trim() || "مورد", unitCost: live.unit_cost };
}

export function lastSaleLabel(sales: ProductSaleRow[]): { number: number; unitPrice: number } | null {
  const live = [...sales].reverse().find((s) => s.status !== "void");
  if (!live) return null;
  return { number: live.number, unitPrice: live.unit_price };
}

export function monthSales(sales: ProductSaleRow[], nowMs = Date.now()): { qty: number; revenue: number } {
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

export function marginPiasters(product: Pick<ProductProfileProduct, "sale_price" | "cost_price">): number {
  return (product.sale_price ?? 0) - (product.cost_price ?? 0);
}

export function marginPercent(product: Pick<ProductProfileProduct, "sale_price" | "cost_price">): number | null {
  const sale = product.sale_price ?? 0;
  if (sale <= 0) return null;
  return Math.round(((sale - (product.cost_price ?? 0)) * 100) / sale);
}

function isoish(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value}T00:00:00Z`;
  return /[Zz]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`;
}

export type PricePoint = { at: string; value: number; kind: "cost" | "listed" | "actual" };

export function buildPricePoints(input: {
  purchases: ProductPurchaseRow[];
  sales: ProductSaleRow[];
  price_changes: ProductPriceChange[];
  canViewCost: boolean;
}): PricePoint[] {
  const points: PricePoint[] = [];
  if (input.canViewCost) {
    for (const p of input.purchases) {
      if (p.status === "void") continue;
      points.push({ at: p.invoice_date, value: p.unit_cost, kind: "cost" });
    }
  }
  for (const c of input.price_changes) {
    const v = asNum(c.after?.sale_price);
    if (v !== null) points.push({ at: c.at, value: v, kind: "listed" });
  }
  for (const s of input.sales) {
    if (s.status === "void") continue;
    points.push({ at: s.invoice_date, value: s.unit_price, kind: "actual" });
  }
  return points.sort((a, b) => a.at.localeCompare(b.at));
}

function asNum(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function filterPoints(points: PricePoint[], period: "week" | "month" | "all"): PricePoint[] {
  if (period === "all" || points.length === 0) return points;
  const lastPoint = points[points.length - 1];
  if (!lastPoint) return points;
  const last = Date.parse(isoish(lastPoint.at));
  if (Number.isNaN(last)) return points;
  const windowMs = (period === "week" ? 7 : 30) * 86400000;
  return points.filter((p) => {
    const t = Date.parse(isoish(p.at));
    return !Number.isNaN(t) && t >= last - windowMs;
  });
}

export function priceSummary(points: PricePoint[]): { highest: number; lowest: number; latest: number } | null {
  if (points.length === 0) return null;
  let highest = -Infinity;
  let lowest = Infinity;
  const lastPoint = points[points.length - 1];
  if (!lastPoint) return null;
  let latest = lastPoint.value;
  let latestT = -Infinity;
  for (const p of points) {
    if (p.value > highest) highest = p.value;
    if (p.value < lowest) lowest = p.value;
    const t = Date.parse(isoish(p.at));
    if (!Number.isNaN(t) && t >= latestT) {
      latestT = t;
      latest = p.value;
    }
  }
  return { highest, lowest, latest };
}

export function formatShortDate(value: string | null | undefined): string {
  if (!value) return "—";
  const t = Date.parse(isoish(value));
  if (Number.isNaN(t)) return value.slice(0, 10);
  return new Intl.DateTimeFormat("en-GB", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Africa/Cairo" }).format(new Date(t));
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const t = Date.parse(isoish(value));
  if (Number.isNaN(t)) return value.slice(0, 16).replace("T", " ");
  return new Intl.DateTimeFormat("en-GB", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Africa/Cairo",
  }).format(new Date(t));
}
