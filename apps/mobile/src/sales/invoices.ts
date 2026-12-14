export type SaleReturnFilter = "all" | "has_return" | "none";

export const SALE_FILTERS: Array<{ key: SaleReturnFilter; label: string }> = [
  { key: "all", label: "الكل" },
  { key: "has_return", label: "فيها مرتجع" },
  { key: "none", label: "بدون مرتجع" },
];

export type InvoiceChipTone = "canceled" | "low" | "out" | "available" | "in_progress";

export interface InvoiceChip {
  tone: InvoiceChipTone;
  label: string;
}

/** The server stores dates as YYYY-MM-DD (or a full ISO string): show the day only. */
export function invoiceDay(value: string | null | undefined): string {
  return (value ?? "").slice(0, 10);
}

export function customerLabel(name: string | null | undefined): string {
  const clean = (name ?? "").trim();
  return clean || "بيع نقدي";
}

export function invoiceChips(sale: { status: string; return_status?: string | null }): InvoiceChip[] {
  const chips: InvoiceChip[] = [];
  if (sale.status === "void") chips.push({ tone: "canceled", label: "ملغاة" });
  if (sale.return_status === "partial") chips.push({ tone: "low", label: "مرتجع جزئي" });
  if (sale.return_status === "full") chips.push({ tone: "out", label: "مرتجع كامل" });
  return chips;
}

export function paymentChip(status: string | null | undefined): InvoiceChip | null {
  if (status === "paid") return { tone: "available", label: "مدفوعة" };
  if (status === "partial") return { tone: "low", label: "دفع جزئي" };
  if (status === "unpaid") return { tone: "out", label: "غير مدفوعة" };
  return null;
}

export function hasMorePages(loaded: number, total: number): boolean {
  return loaded < total;
}

export function saleItemName(item: {
  product_name?: string | null;
  phone_brand?: string | null;
  phone_model?: string | null;
}): string {
  if (item.product_name) return item.product_name;
  const phone = [item.phone_brand, item.phone_model].filter(Boolean).join(" ").trim();
  return phone || "صنف";
}

export function saleKindLabel(kind: string | null | undefined): string {
  if (kind === "phones") return "هواتف";
  if (kind === "mixed") return "مختلط";
  return "منتجات";
}

/** Day plus the Cairo time of creation. Falls back to the day alone if the time cannot be formatted. */
export function invoiceDateTime(createdAt: string | null | undefined, invoiceDate: string | null | undefined): string {
  const day = invoiceDay(invoiceDate);
  if (!createdAt) return day;
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return day;
  try {
    const time = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Cairo",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(d);
    return `${day} · ${time}`;
  } catch {
    return day;
  }
}
