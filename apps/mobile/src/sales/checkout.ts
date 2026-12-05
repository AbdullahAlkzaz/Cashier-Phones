import { saleCreateSchema } from "@cashier/shared";
import type { CartItem } from "./cart";

export type PaymentSplit = { account: string; amount: number };

export type PaymentMethod = {
  code: string;
  name: string;
  type: "cash" | "wallet" | "instapay";
  identifier: string | null;
  brand: string | null;
  holder_name: string | null;
  balance?: number;
};

export type SaleCustomer = {
  id: number;
  name: string;
  phone: string | null;
  credit_limit: number | null;
  remaining?: number;
};

export type PayRow = { id: string; account: string; amount: number | null };

export type CheckoutMode = "cash" | "partial" | "full";

export interface SaleCreateBody {
  idempotency_key: string;
  kind: "products" | "phones";
  customer_id?: number;
  invoice_date: string;
  items: Array<
    | { kind: "product"; product_id: number; qty: number; unit_price: number }
    | { kind: "phone"; phone_id: number; unit_price: number }
  >;
  payments?: PaymentSplit[];
}

export function todayDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function makeIdempotencyKey(): string {
  const c = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (c?.randomUUID) return c.randomUUID();
  // Fallback: RFC4122 v4-like from Math.random (test/env only)
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = Math.floor(Math.random() * 16);
    const v = ch === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function cartSaleKind(items: CartItem[]): "products" | "phones" | "mixed" | "empty" {
  if (items.length === 0) return "empty";
  const kinds = new Set(items.map((i) => i.kind));
  if (kinds.has("product") && kinds.has("phone")) return "mixed";
  return kinds.has("phone") ? "phones" : "products";
}

export function buildSaleItems(items: CartItem[]): SaleCreateBody["items"] {
  return items.map((item) =>
    item.kind === "product"
      ? {
          kind: "product" as const,
          product_id: item.productId,
          qty: item.qty,
          unit_price: item.price,
        }
      : {
          kind: "phone" as const,
          phone_id: item.phoneId,
          unit_price: item.price,
        },
  );
}

export function paymentRowsToSplits(rows: PayRow[]): PaymentSplit[] {
  return rows
    .filter((r) => r.account && r.amount !== null && r.amount > 0)
    .map((r) => ({ account: r.account, amount: r.amount as number }));
}

export function evaluateCheckout(params: {
  total: number;
  mode: CheckoutMode;
  rows: PayRow[];
  customer: SaleCustomer | null;
}): { valid: boolean; error: string | null; paid: number; remaining: number; splits: PaymentSplit[] } {
  const { total, mode, rows, customer } = params;
  if (total <= 0) return { valid: false, error: "السلة فارغة", paid: 0, remaining: 0, splits: [] };
  if (mode === "full") {
    if (!customer) return { valid: false, error: "اختر العميل لتسجيل الباقي عليه", paid: 0, remaining: total, splits: [] };
    return { valid: true, error: null, paid: 0, remaining: total, splits: [] };
  }

  if (rows.length === 0) {
    return { valid: false, error: "اختر طريقة الدفع", paid: 0, remaining: total, splits: [] };
  }

  // Single cash row: amount null means full total (desktop-like behavior).
  const firstRow = rows[0];
  const normalizedRows: PayRow[] =
    mode === "cash" && rows.length === 1 && firstRow && firstRow.amount === null
      ? [{ ...firstRow, amount: total }]
      : rows;

  const splits = paymentRowsToSplits(normalizedRows);
  const paid = splits.reduce((s, p) => s + p.amount, 0);
  const hasInvalid = normalizedRows.some((r) => !r.account || r.amount === null || r.amount <= 0);
  if (hasInvalid) {
    return { valid: false, error: "أدخل مبلغًا صحيحًا لكل وسيلة دفع", paid, remaining: Math.max(0, total - paid), splits };
  }
  const seen = new Set<string>();
  for (const r of normalizedRows) {
    if (seen.has(r.account)) return { valid: false, error: "وسيلة الدفع مكررة", paid, remaining: Math.max(0, total - paid), splits };
    seen.add(r.account);
  }

  if (mode === "cash") {
    if (paid !== total) return { valid: false, error: "مجموع الدفع يجب أن يساوي الإجمالي", paid, remaining: total - paid, splits };
    return { valid: true, error: null, paid, remaining: 0, splits };
  }

  // partial
  if (!customer) return { valid: false, error: "اختر العميل لتسجيل الباقي عليه", paid, remaining: Math.max(0, total - paid), splits };
  if (paid <= 0) return { valid: false, error: "اكتب المبلغ المدفوع الآن", paid, remaining: total, splits };
  if (paid >= total) return { valid: false, error: "المدفوع يجب أن يكون أقل من الإجمالي؛ الباقي يُسجّل دينًا", paid, remaining: Math.max(0, total - paid), splits };
  return { valid: true, error: null, paid, remaining: total - paid, splits };
}

export function buildSaleBody(params: {
  idempotencyKey: string;
  items: CartItem[];
  mode: CheckoutMode;
  customer: SaleCustomer | null;
  rows: PayRow[];
  invoiceDate?: string;
}): SaleCreateBody {
  const kind = cartSaleKind(params.items);
  if (kind !== "products" && kind !== "phones") {
    throw new Error(kind === "mixed" ? "لا يمكن دمج منتجات وهواتف في نفس الفاتورة" : "السلة فارغة");
  }
  const body: SaleCreateBody = {
    idempotency_key: params.idempotencyKey,
    kind,
    invoice_date: params.invoiceDate ?? todayDate(),
    items: buildSaleItems(params.items),
  };
  if (params.mode === "full") {
    if (!params.customer) throw new Error("العميل مطلوب للبيع الآجل");
    body.customer_id = params.customer.id;
    body.payments = [];
  } else if (params.mode === "partial") {
    if (!params.customer) throw new Error("العميل مطلوب للبيع الآجل");
    body.customer_id = params.customer.id;
    body.payments = paymentRowsToSplits(params.rows);
  } else {
    // cash: mirror desktop - omit payments, server defaults to full cash.
    // Keep payments omitted (no customer_id).
  }
  return body;
}

export function validateSaleBody(body: SaleCreateBody) {
  return saleCreateSchema.safeParse(body);
}

export function shouldRetrySaleSave(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { status?: number; code?: string };
  if (e.code === "TIMEOUT") return true;
  if (e.status === 0) return true;
  return false;
}

export async function createSaleWithRetry<T>(params: {
  create: (key: string) => Promise<T>;
  idempotencyKey: string;
  maxAttempts?: number;
  onRetry?: (attempt: number) => void;
  sleep?: (ms: number) => Promise<void>;
}): Promise<T> {
  const maxAttempts = params.maxAttempts ?? 4;
  const sleep = params.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await params.create(params.idempotencyKey);
    } catch (err) {
      lastErr = err;
      if (!shouldRetrySaleSave(err) || attempt === maxAttempts) throw err;
      params.onRetry?.(attempt);
      await sleep(Math.min(500 * 2 ** (attempt - 1), 3000));
    }
  }
  throw lastErr;
}

export function createInFlightLock() {
  let busy = false;
  return {
    get busy() { return busy; },
    async run<T>(fn: () => Promise<T>): Promise<T | undefined> {
      if (busy) return undefined;
      busy = true;
      try {
        return await fn();
      } finally {
        busy = false;
      }
    },
  };
}
