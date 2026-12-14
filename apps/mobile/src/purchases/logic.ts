import { formatEGP } from "@cashier/shared";
import type { StatusTone } from "../components/ui";
import { toLatinDigits } from "../repairs/logic";

export type PurchaseKind = "products" | "phones";
export type PurchasePaymentStatus = "paid" | "partial" | "unpaid";
export type PurchaseStatus = "posted" | "void";

export const PURCHASE_KIND_OPTIONS: ReadonlyArray<{ key: PurchaseKind; label: string }> = [
  { key: "products", label: "منتجات" },
  { key: "phones", label: "هواتف" },
];

export const PURCHASE_PAYMENT_OPTIONS: ReadonlyArray<{
  key: PurchasePaymentStatus;
  label: string;
}> = [
  { key: "paid", label: "مدفوع" },
  { key: "partial", label: "مدفوع جزئيًا" },
  { key: "unpaid", label: "غير مدفوع" },
];

export function purchaseKindLabel(kind: string | null | undefined): string {
  if (kind === "products") return "منتجات";
  if (kind === "phones") return "هواتف";
  return "غير معروف";
}

export function purchaseStatusLabel(status: string | null | undefined): string {
  if (status === "void") return "ملغية";
  if (status === "posted") return "مُرحّلة";
  return "غير معروف";
}

export function purchaseStatusTone(status: string | null | undefined): StatusTone {
  if (status === "void") return "canceled";
  if (status === "posted") return "available";
  return "in_progress";
}

export function paymentStatusLabel(status: string | null | undefined): string {
  if (status === "paid") return "مدفوع";
  if (status === "partial") return "مدفوع جزئيًا";
  if (status === "unpaid") return "غير مدفوع";
  return "غير معروف";
}

export function paymentStatusTone(status: string | null | undefined): StatusTone {
  if (status === "paid") return "available";
  if (status === "partial") return "in_progress";
  if (status === "unpaid") return "out";
  return "canceled";
}

export function purchasePartyLabel(row: {
  supplier_name?: string | null;
  seller_name?: string | null;
  is_individual?: boolean | number | null;
}): string {
  if (row.is_individual || row.seller_name) {
    const name = row.seller_name?.trim();
    return name ? `فرد · ${name}` : "فرد";
  }
  const supplier = row.supplier_name?.trim();
  return supplier || "مورد غير محدد";
}

export function maskNationalId(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const digits = toLatinDigits(value).replace(/\D/g, "");
  if (digits.length < 4) return null;
  return `••••${digits.slice(-4)}`;
}

export function normalizePurchaseSearch(
  value: string,
  maxLength: number = 40,
): string {
  return toLatinDigits(value).trim().slice(0, maxLength);
}

export type PurchaseListFilters = {
  search?: string;
  kind?: PurchaseKind | "";
  payment_status?: PurchasePaymentStatus | "";
  supplier_id?: number | null;
  date_from?: string;
  date_to?: string;
};

export function buildPurchaseListParams(
  filters: PurchaseListFilters,
  page: number,
  pageSize: number,
): {
  search?: string;
  kind?: string;
  payment_status?: string;
  supplier_id?: number;
  date_from?: string;
  date_to?: string;
  page: number;
  page_size: number;
} {
  const search = normalizePurchaseSearch(filters.search ?? "", 40);
  const params: {
    search?: string;
    kind?: string;
    payment_status?: string;
    supplier_id?: number;
    date_from?: string;
    date_to?: string;
    page: number;
    page_size: number;
  } = { page, page_size: pageSize };
  if (search) params.search = search;
  if (filters.kind) params.kind = filters.kind;
  if (filters.payment_status) params.payment_status = filters.payment_status;
  if (typeof filters.supplier_id === "number" && filters.supplier_id > 0) {
    params.supplier_id = filters.supplier_id;
  }
  const from = filters.date_from?.trim();
  const to = filters.date_to?.trim();
  if (from) params.date_from = from;
  if (to) params.date_to = to;
  return params;
}

export function buildIndividualListParams(
  search: string,
  page: number,
  pageSize: number,
): { search?: string; page: number; page_size: number } {
  const normalized = normalizePurchaseSearch(search, 60);
  return {
    ...(normalized ? { search: normalized } : {}),
    page,
    page_size: pageSize,
  };
}

export function moneyPiasters(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

export function moneyOrDash(value: unknown): string {
  const p = moneyPiasters(value);
  return p === null ? "—" : formatEGP(p);
}

export type PurchaseListMoneyRow = {
  id: number;
  number: number;
  total?: number | null;
  paid?: number | null;
  returned?: number | null;
  remaining?: number | null;
  payment_status?: string | null;
  status?: string | null;
};

export type PurchaseDetailRow = {
  id: number;
  number: number;
  total?: number | null;
  status?: string | null;
  kind?: string | null;
  tax?: number | null;
  supplier_name?: string | null;
  seller_name?: string | null;
  is_individual?: boolean | number | null;
  invoice_date?: string | null;
  notes?: string | null;
  items?: unknown[];
};

export type PurchaseDetailView = {
  detail: PurchaseDetailRow;
  money: {
    paid: number | null;
    returned: number | null;
    remaining: number | null;
    payment_status: string | null;
  } | null;
};

export function mergePurchaseDetail(
  detail: PurchaseDetailRow,
  listRow?: PurchaseListMoneyRow | null,
): PurchaseDetailView {
  const row = listRow && listRow.id === detail.id ? listRow : null;
  if (!row) {
    return { detail, money: null };
  }
  return {
    detail,
    money: {
      paid: moneyPiasters(row.paid),
      returned: moneyPiasters(row.returned),
      remaining: moneyPiasters(row.remaining),
      payment_status: typeof row.payment_status === "string" ? row.payment_status : null,
    },
  };
}

export type PurchaseSummary = {
  month_purchases?: number | null;
  month_invoice_count?: number | null;
  month_returns?: number | null;
  payable?: number | null;
  overdue_count?: number | null;
  overdue_amount?: number | null;
};

export function summaryCells(summary: PurchaseSummary | null | undefined): {
  monthPurchases: string;
  payable: string;
  overdue: string;
} {
  return {
    monthPurchases: moneyOrDash(summary?.month_purchases),
    payable: moneyOrDash(summary?.payable),
    overdue: moneyOrDash(summary?.overdue_amount),
  };
}

export function hasActivePurchaseFilters(filters: PurchaseListFilters): boolean {
  return Boolean(
    filters.kind ||
      filters.payment_status ||
      (typeof filters.supplier_id === "number" && filters.supplier_id > 0) ||
      filters.date_from?.trim() ||
      filters.date_to?.trim(),
  );
}
