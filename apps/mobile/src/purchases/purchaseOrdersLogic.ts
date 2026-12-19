import type { PurchaseOrderKind } from "../lib/api";

export type PoShortageItem = {
  product_id: number;
  name: string;
  qty_requested: number;
  supplier_id: number | null;
};

export type PoSupplierGroup = {
  supplier_id: number;
  supplier_name: string;
  items: Array<{ product_id: number; qty_ordered: number }>;
};

export function groupShortagesBySupplier(
  items: PoShortageItem[],
  supplierNameById: Map<number, string>,
): { groups: PoSupplierGroup[]; missingSupplierCount: number } {
  const missingSupplierCount = items.filter((it) => it.supplier_id == null).length;
  const map = new Map<number, PoSupplierGroup>();
  for (const it of items) {
    if (it.supplier_id == null) continue;
    const g = map.get(it.supplier_id) ?? {
      supplier_id: it.supplier_id,
      supplier_name: supplierNameById.get(it.supplier_id) ?? "مورد",
      items: [],
    };
    g.items.push({ product_id: it.product_id, qty_ordered: Math.max(1, Math.floor(it.qty_requested || 1)) });
    map.set(it.supplier_id, g);
  }
  const groups = [...map.values()].sort((a, b) => a.supplier_name.localeCompare(b.supplier_name, "ar"));
  return { groups, missingSupplierCount };
}

export function buildPurchaseOrderCreateBody(input: {
  request_id: string;
  supplier_id: number;
  kind: PurchaseOrderKind;
  items: Array<{ product_id: number; qty_ordered: number }>;
  append_to_order_id?: number;
  create_new?: boolean;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    request_id: input.request_id,
    supplier_id: input.supplier_id,
    kind: input.kind,
    items: input.items.map((it) => ({ product_id: it.product_id, qty_ordered: Math.max(1, Math.floor(it.qty_ordered || 1)) })),
  };
  if (input.append_to_order_id != null) body.append_to_order_id = input.append_to_order_id;
  if (input.create_new) body.create_new = true;
  return body;
}

export function isOpenOrderExists(err: unknown): err is { code: string; details?: { open_order?: { id: number; number: number; item_count: number } } } {
  if (!err || typeof err !== "object") return false;
  const e = err as any;
  return e.code === "OPEN_ORDER_EXISTS";
}

export function openOrderFromError(err: unknown): { id: number; number: number; item_count: number } | null {
  if (!isOpenOrderExists(err)) return null;
  const o = (err as any).details?.open_order;
  if (!o || typeof o !== "object") return null;
  const id = Number((o as any).id);
  const number = Number((o as any).number);
  const item_count = Number((o as any).item_count ?? 0);
  if (!Number.isFinite(id) || !Number.isFinite(number)) return null;
  return { id, number, item_count };
}

export function poStatusLabel(status: string): string {
  if (status === "open") return "مفتوح";
  if (status === "converted") return "مغلق";
  if (status === "cancelled") return "ملغي";
  return status;
}

export function poStatusTone(status: string): "in_progress" | "available" | "canceled" {
  if (status === "open") return "in_progress";
  if (status === "converted") return "available";
  return "canceled";
}

export function purchaseOrderKindLabel(kind: string): string {
  return kind === "phones" ? "هواتف" : "منتجات";
}

export function buildPhoneOrderCreateBody(input: {
  supplier_id: number;
  device_model_id: number;
  description: string;
  qty_ordered: number;
  request_id?: string;
}): Record<string, unknown> {
  return {
    ...(input.request_id ? { request_id: input.request_id } : {}),
    supplier_id: input.supplier_id,
    kind: "phones",
    items: [
      {
        device_model_id: input.device_model_id,
        description: input.description,
        qty_ordered: Math.max(1, Math.floor(input.qty_ordered || 1)),
      },
    ],
  };
}

// ---------------- PO line receive status (display only) ----------------

export type PoLineStatus = "done" | "partial" | "none";

export function poLineStatus(ordered: number, received: number): PoLineStatus {
  const o = Math.max(0, Math.floor(Number(ordered) || 0));
  const r = Math.max(0, Math.floor(Number(received) || 0));
  if (r >= o) return "done";
  if (r > 0) return "partial";
  return "none";
}

export type PoLineStatusCounts = { done: number; partial: number; none: number };

export function poLineStatusCounts(
  lines: Array<{ qty_ordered: number; qty_received: number }>,
): PoLineStatusCounts {
  const counts: PoLineStatusCounts = { done: 0, partial: 0, none: 0 };
  for (const line of lines) {
    counts[poLineStatus(line.qty_ordered, line.qty_received)] += 1;
  }
  return counts;
}

export function poLineStatusTone(
  lineStatus: PoLineStatus,
  orderStatus: string,
): "available" | "low" | "out" | "in_progress" {
  if (lineStatus === "done") return "available";
  if (lineStatus === "partial") return "low";
  if (orderStatus === "open") {
    return "in_progress";
  }
  return "out";
}

export function poLineStatusLabel(lineStatus: PoLineStatus, orderStatus: string): string {
  if (lineStatus === "done") return "تم";
  if (lineStatus === "partial") return "جزئي";
  return orderStatus === "open" ? "لسه" : "ما جاش";
}


// ---------------- receive / convert (phase 2 logic, tested now) ----------------

export type ReceiveProductLine = {
  order_item_id: number;
  product_id: number;
  name: string;
  qty_ordered: number;
  qty_received_before: number;
  qty_remaining: number;
  /** user input: how many arrived now */
  qty_now: number;
  unit_cost: number | null; // piasters
  notArrived: boolean;
  isExtra: boolean;
};

export type ReceivePhoneUnit = {
  localId: string;
  order_item_id: number;
  device_model_id: number | null;
  description: string;
  notArrived: boolean;
  isExtra: boolean;
  unit_cost: number | null; // piasters
  phone: {
    brand: string;
    model: string;
    storage?: string;
    color?: string;
    imei: string;
    imei2?: string;
    serial?: string;
    condition: "new" | "used";
    condition_notes?: string;
    sale_price: number;
    min_sale_price?: number;
  } | null;
};

export type ConvertBuildResult =
  | { ok: true; body: Record<string, unknown>; hasAnyReceived: boolean }
  | { ok: false; error: "NO_RECEIVED_ITEMS" | "MISSING_UNIT_COST" | "MISSING_PHONE_DATA" };

export function clampReceiveQty(value: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, Math.floor(value)));
}

export function markProductLineNotArrived<T extends { notArrived: boolean; qty_now: number }>(line: T): T {
  return { ...line, notArrived: true, qty_now: 0 };
}

export function restoreProductLineArrived<T extends { notArrived: boolean; qty_now: number; qty_remaining: number }>(line: T): T {
  return { ...line, notArrived: false, qty_now: Math.max(0, Math.floor(line.qty_remaining || 0)) };
}

export function validateProductReceiveLines(lines: ReceiveProductLine[], canManage: boolean): string | null {
  const normal = lines.filter((l) => !l.isExtra);
  const extras = lines.filter((l) => l.isExtra);
  let any = false;
  for (const l of normal) {
    if (l.notArrived) continue;
    const qty = clampReceiveQty(l.qty_now, 999999);
    if (qty <= 0) continue;
    any = true;
    if (qty > l.qty_remaining && !canManage) return "الكمية المستلمة أكبر من المتبقي";
    if (l.unit_cost == null || l.unit_cost <= 0) return "سعر الوحدة مطلوب";
  }
  for (const l of extras) {
    if (l.notArrived) continue;
    const qty = clampReceiveQty(l.qty_now, 999999);
    if (qty <= 0) continue;
    any = true;
    if (!canManage) return "إضافة صنف زيادة تحتاج صلاحية الإدارة";
    if (l.unit_cost == null || l.unit_cost <= 0) return "سعر الوحدة مطلوب";
    if (!l.product_id) return "اختر الصنف";
  }
  if (!any) return "لا توجد أصناف مستلمة";
  return null;
}

export function validatePhoneReceiveUnits(units: ReceivePhoneUnit[], canManage: boolean): string | null {
  let any = false;
  for (const u of units) {
    if (u.notArrived) continue;
    if (u.isExtra && !canManage) return "إضافة صنف زيادة تحتاج صلاحية الإدارة";
    any = true;
    if (u.unit_cost == null || u.unit_cost <= 0) return "سعر الوحدة مطلوب";
    const imei = (u.phone?.imei ?? "").trim();
    if (!imei) return "رقم IMEI مطلوب";
  }
  if (!any) return "لا توجد أصناف مستلمة";
  return null;
}

export function buildReceiveRequestId(): string {
  return `recv-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function computeReceiveTotals(lines: Array<{ qty: number; unit_cost: number | null; notArrived?: boolean }>): { subtotal: number; total: number } {
  let subtotal = 0;
  for (const l of lines) {
    if (l.notArrived) continue;
    const qty = Math.max(0, Math.floor(l.qty || 0));
    const cost = l.unit_cost ?? 0;
    if (qty > 0 && cost > 0) subtotal += qty * cost;
  }
  return { subtotal, total: subtotal };
}

export function splitProductLinesByRemaining<T extends { qty_remaining: number; isExtra: boolean }>(lines: T[]): { receivable: T[]; fullyReceived: T[] } {
  const receivable: T[] = [];
  const fullyReceived: T[] = [];
  for (const l of lines) {
    if (!l.isExtra && l.qty_remaining <= 0) fullyReceived.push(l);
    else receivable.push(l);
  }
  return { receivable, fullyReceived };
}


export function buildProductConvertBody(input: {
  request_id: string;
  invoice_date: string;
  notes?: string;
  paid_now?: number;
  payments?: unknown[];
  close_with_received: boolean;
  lines: ReceiveProductLine[];
}): ConvertBuildResult {
  const normal = input.lines.filter((l) => !l.isExtra);
  const extras = input.lines.filter((l) => l.isExtra && !l.notArrived && l.qty_now > 0);

  const items: any[] = [];
  let hasAnyReceived = false;
  for (const line of normal) {
    const qty = line.notArrived ? 0 : clampReceiveQty(line.qty_now, 999999);
    if (qty > 0) {
      if (line.unit_cost == null || !Number.isFinite(line.unit_cost) || line.unit_cost <= 0) {
        return { ok: false, error: "MISSING_UNIT_COST" };
      }
      hasAnyReceived = true;
      items.push({ order_item_id: line.order_item_id, qty_received: qty, unit_cost: line.unit_cost });
    } else {
      items.push({ order_item_id: line.order_item_id, qty_received: 0 });
    }
  }

  const extraItems: any[] = [];
  for (const line of extras) {
    const qty = clampReceiveQty(line.qty_now, 999999);
    if (qty <= 0) continue;
    if (line.unit_cost == null || !Number.isFinite(line.unit_cost) || line.unit_cost <= 0) {
      return { ok: false, error: "MISSING_UNIT_COST" };
    }
    hasAnyReceived = true;
    extraItems.push({ product_id: line.product_id, qty_received: qty, unit_cost: line.unit_cost });
  }

  if (!hasAnyReceived) return { ok: false, error: "NO_RECEIVED_ITEMS" };

  const body: Record<string, unknown> = {
    request_id: input.request_id,
    invoice_date: input.invoice_date,
    items,
    close_with_received: input.close_with_received === true,
  };
  if (input.notes?.trim()) body.notes = input.notes.trim();
  if (typeof input.paid_now === "number") body.paid_now = input.paid_now;
  if (input.payments && input.payments.length > 0) body.payments = input.payments;
  if (extraItems.length > 0) body.extras = { product_items: extraItems, phone_items: [] };
  return { ok: true, body, hasAnyReceived: true };
}

export function buildPhoneConvertBody(input: {
  request_id: string;
  invoice_date: string;
  notes?: string;
  paid_now?: number;
  payments?: unknown[];
  close_with_received: boolean;
  /** all phone units (normal + extra), one entry per unit */
  units: ReceivePhoneUnit[];
  /** original order items for including 0-received lines */
  orderItemIds: number[];
}): ConvertBuildResult {
  const grouped = new Map<number, ReceivePhoneUnit[]>();
  for (const id of input.orderItemIds) grouped.set(id, []);
  for (const u of input.units) {
    if (u.isExtra) continue;
    if (u.notArrived) continue;
    const arr = grouped.get(u.order_item_id) ?? [];
    arr.push(u);
    grouped.set(u.order_item_id, arr);
  }

  const items: any[] = [];
  let hasAnyReceived = false;
  for (const [order_item_id, lines] of grouped.entries()) {
    if (lines.length === 0) {
      items.push({ order_item_id, qty_received: 0 });
      continue;
    }
    const phones: any[] = [];
    for (const line of lines) {
      if (line.unit_cost == null || !Number.isFinite(line.unit_cost) || line.unit_cost <= 0) return { ok: false, error: "MISSING_UNIT_COST" };
      if (!line.phone || !line.phone.imei || !line.phone.brand || !line.phone.model) return { ok: false, error: "MISSING_PHONE_DATA" };
      phones.push({ unit_cost: line.unit_cost, phone: line.phone });
    }
    hasAnyReceived = true;
    items.push({ order_item_id, qty_received: lines.length, phones });
  }

  const extras = input.units.filter((u) => u.isExtra && !u.notArrived);
  const extraGroups = new Map<string, { device_model_id: number; description: string; phones: any[] }>();
  for (const line of extras) {
    if (line.unit_cost == null || !Number.isFinite(line.unit_cost) || line.unit_cost <= 0) return { ok: false, error: "MISSING_UNIT_COST" };
    if (!line.phone || !line.phone.imei || !line.phone.brand || !line.phone.model) return { ok: false, error: "MISSING_PHONE_DATA" };
    const key = `${line.device_model_id ?? 0}::${line.description}`;
    const cur = extraGroups.get(key) ?? { device_model_id: Number(line.device_model_id || 0), description: line.description || "هاتف", phones: [] };
    cur.phones.push({ unit_cost: line.unit_cost, phone: line.phone });
    extraGroups.set(key, cur);
    hasAnyReceived = true;
  }

  if (!hasAnyReceived) return { ok: false, error: "NO_RECEIVED_ITEMS" };

  const body: Record<string, unknown> = {
    request_id: input.request_id,
    invoice_date: input.invoice_date,
    items,
    close_with_received: input.close_with_received === true,
  };
  if (input.notes?.trim()) body.notes = input.notes.trim();
  if (typeof input.paid_now === "number") body.paid_now = input.paid_now;
  if (input.payments && input.payments.length > 0) body.payments = input.payments;
  const extraPhoneItems = Array.from(extraGroups.values());
  if (extraPhoneItems.length > 0) body.extras = { product_items: [], phone_items: extraPhoneItems };
  return { ok: true, body, hasAnyReceived: true };
}
