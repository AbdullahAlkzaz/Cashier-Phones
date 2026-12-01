/** Renderer-only view of a customer row. Money stays in integer piasters. */
export type CustomerView = {
  id: number;
  name: string;
  phone: string | null;
  notes?: string | null;
  is_active?: number;
  credit_limit: number | null;
  created_at?: string;
  remaining: number;
  oldest_doc_date?: string | null;
  document_count?: number;
};

/** One place for the three credit-limit meanings used by forms and badges. */
export type CreditLimitMode = "unlimited" | "blocked" | "limit";
export function creditLimitMode(limit: number | null | undefined): CreditLimitMode {
  if (limit === null || limit === undefined) return "unlimited";
  return limit === 0 ? "blocked" : "limit";
}

/** A customer handed to a new sale form from the customers page. */
export type SaleCustomer = Pick<
  CustomerView,
  "id" | "name" | "phone" | "credit_limit" | "remaining"
>;

export function customerDocumentLabel(docType: string): string {
  return docType === "customer_opening" ? "رصيد افتتاحي" : "فاتورة بيع";
}

export function customerLineLabel(type: string): string {
  if (type === "sale") return "فاتورة بيع";
  if (type === "opening") return "رصيد افتتاحي";
  if (type === "payment") return "دفعة استُلمت";
  if (type === "return") return "مرتجع";
  return type;
}
