import { normalizeSearchText, sqlNormalize } from "@cashier/shared";
import type { Db } from "../db/index.js";
import * as allocationsRepo from "./paymentAllocationsRepository.js";
import * as customersRepo from "./customersRepository.js";
import * as suppliersRepo from "./suppliersRepository.js";
import * as salesRepo from "./salesRepository.js";
import * as repairsRepo from "./repairsRepository.js";
import { numericSearchText } from "../search.js";

export type SearchType =
  | "product"
  | "phone"
  | "customer"
  | "supplier"
  | "sale"
  | "purchase"
  | "repair";

export type SearchContext = {
  isOwner: boolean;
  permissions: string[];
  userId: number | null;
  canViewAllRepairs: boolean;
};

export type RawHit = {
  type: SearchType;
  id: number;
  rank: number;
};

export type SearchResult = {
  type: SearchType;
  id: number;
  title: string;
  subtitle?: string;
  number?: number;
  route: string;
  exact: boolean;
  score: number;
  data?: Record<string, unknown>;
  /** Safe summary for the result row (amount in piasters, ISO date). */
  meta?: { amount?: number; date?: string };
};

/** Amount and date shown beside a sale or repair result. Pure and typed, no raw row leaks out. */
export function resultMeta(
  result: Pick<SearchResult, "type" | "data">,
): { amount?: number; date?: string } | undefined {
  const data = result.data ?? {};
  const num = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? value : undefined;
  const text = (value: unknown) =>
    typeof value === "string" && value ? value : undefined;
  let amount: number | undefined;
  let date: string | undefined;
  if (result.type === "sale" || result.type === "purchase") {
    amount = num(data.total);
    date = text(data.invoice_date);
  } else if (result.type === "repair") {
    amount = num(data.final_price) ?? num(data.estimated_price);
    date = text(data.received_at);
  } else {
    return undefined;
  }
  const meta: { amount?: number; date?: string } = {};
  if (amount !== undefined) meta.amount = amount;
  if (date !== undefined) meta.date = date;
  return Object.keys(meta).length ? meta : undefined;
}

const TYPE_PERMISSION: Record<SearchType, string> = {
  product: "tab.inventory.products",
  phone: "tab.inventory.phones",
  customer: "page.customers",
  supplier: "page.suppliers",
  sale: "page.sales",
  purchase: "page.purchases",
  repair: "page.repairs",
};

function has(permissions: string[], permission: string): boolean {
  return permissions.includes(permission);
}

export function allowedTypes(
  requested: SearchType[],
  ctx: SearchContext,
): SearchType[] {
  const canListProducts =
    ctx.isOwner ||
    has(ctx.permissions, "tab.inventory.products") ||
    (has(ctx.permissions, "page.inventory") &&
      (has(ctx.permissions, "action.sale.create") ||
        has(ctx.permissions, "action.repair.addPart")));
  const canListPhones =
    ctx.isOwner ||
    has(ctx.permissions, "tab.inventory.phones") ||
    (has(ctx.permissions, "page.inventory") &&
      (has(ctx.permissions, "action.sale.create") ||
        has(ctx.permissions, "action.repair.addPart")));

  return requested.filter((type) => {
    if (ctx.isOwner) return true;
    if (type === "product") return canListProducts;
    if (type === "phone") return canListPhones;
    return ctx.permissions.includes(TYPE_PERMISSION[type]);
  });
}

function ftsPhrase(q: string): string {
  return `"${q.replace(/"/g, '""')}"`;
}

function ftsForType(
  db: Db,
  type: SearchType,
  q: string,
  limit: number,
  sellable: boolean,
): RawHit[] {
  let sql = "";
  if (type === "phone" && sellable) {
    sql = `SELECT sf.entity_id AS id, bm25(search_fts) AS rank
             FROM search_fts sf JOIN phones ph ON ph.id = sf.entity_id
            WHERE search_fts MATCH ? AND sf.entity_type = ? AND sf.is_active = 1
              AND ph.status = 'in_stock'
            ORDER BY rank
            LIMIT ?`;
  } else {
    sql = `SELECT entity_id AS id, bm25(search_fts) AS rank
             FROM search_fts
            WHERE search_fts MATCH ? AND entity_type = ? AND is_active = 1
            ORDER BY rank
            LIMIT ?`;
  }
  const rows = db.prepare(sql).all(ftsPhrase(q), type, limit) as Array<{ id: number; rank: number }>;
  return rows.map((row) => ({ type, id: row.id, rank: row.rank }));
}

function prefixForType(
  db: Db,
  type: SearchType,
  q: string,
  limit: number,
  sellable: boolean,
): RawHit[] {
  const like = `%${q}%`;
  let sql = "";
  if (type === "product") {
    const activeFilter = sellable ? " AND p.is_active = 1" : "";
    sql = `SELECT id FROM products p
            WHERE (${sqlNormalize("p.name")} LIKE ? OR ${sqlNormalize("COALESCE(p.sku,'')")} LIKE ? OR ${sqlNormalize("COALESCE(p.barcode,'')")} LIKE ?)${activeFilter}
            LIMIT ?`;
  } else if (type === "phone") {
    const statusFilter = sellable ? " AND ph.status = 'in_stock'" : "";
    sql = `SELECT id FROM phones ph
            WHERE (${sqlNormalize("ph.brand")} LIKE ? OR ${sqlNormalize("ph.model")} LIKE ? OR ${sqlNormalize("COALESCE(ph.serial,'')")} LIKE ? OR ${sqlNormalize("ph.imei")} LIKE ? OR ${sqlNormalize("COALESCE(ph.imei2,'')")} LIKE ?)${statusFilter}
            LIMIT ?`;
  } else if (type === "customer") {
    sql = `SELECT id FROM customers c
            WHERE ${sqlNormalize("c.name")} LIKE ? OR ${sqlNormalize("COALESCE(c.phone,'')")} LIKE ?
            LIMIT ?`;
  } else if (type === "supplier") {
    sql = `SELECT id FROM suppliers s
            WHERE ${sqlNormalize("s.name")} LIKE ? OR ${sqlNormalize("COALESCE(s.phone,'')")} LIKE ? OR ${sqlNormalize("COALESCE(s.business,'')")} LIKE ?
            LIMIT ?`;
  } else {
    return [];
  }
  const params: Array<string | number> =
    type === "product"
      ? [like, like, like, limit]
      : type === "phone"
        ? [like, like, like, like, like, limit]
        : type === "customer"
          ? [like, like, limit]
          : [like, like, like, limit];
  const rows = db.prepare(sql).all(...params) as Array<{ id: number }>;
  return rows.map((row, index) => ({ type, id: row.id, rank: index }));
}

function hydrateProduct(db: Db, id: number): SearchResult | null {
  const row = db
    .prepare(
      `SELECT p.*, c.name AS category_name,
              COALESCE((SELECT SUM(sm.qty_change) FROM stock_movements sm WHERE sm.product_id = p.id), 0) AS current_qty
         FROM products p LEFT JOIN categories c ON c.id = p.category_id
        WHERE p.id = ?`,
    )
    .get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  const q = ""; // exactness is computed by caller via normalized query
  void q;
  return {
    type: "product",
    id: Number(row.id),
    title: String(row.name ?? ""),
    subtitle: [row.sku, row.barcode, row.type].filter(Boolean).join(" · ") || undefined,
    route: "inventory",
    exact: false,
    score: 0,
    data: row,
  };
}

function hydratePhone(db: Db, id: number): SearchResult | null {
  const row = db
    .prepare(
      `SELECT ph.*,
              (SELECT COUNT(*) FROM phone_images img WHERE img.phone_id = ph.id) AS image_count
         FROM phones ph WHERE ph.id = ?`,
    )
    .get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    type: "phone",
    id: Number(row.id),
    title: `${row.brand ?? ""} ${row.model ?? ""}`.trim(),
    subtitle: String(row.imei ?? ""),
    route: "inventory",
    exact: false,
    score: 0,
    data: row,
  };
}

function hydrateCustomer(db: Db, id: number): SearchResult | null {
  const row = customersRepo.findCustomer(db, id);
  if (!row) return null;
  return {
    type: "customer",
    id: row.id,
    title: row.name,
    subtitle: row.phone ?? undefined,
    route: "customers",
    exact: false,
    score: 0,
    data: { ...row, remaining: allocationsRepo.customerRemaining(db, id) },
  };
}

function hydrateSupplier(db: Db, id: number): SearchResult | null {
  const row = suppliersRepo.findSupplier(db, id);
  if (!row) return null;
  return {
    type: "supplier",
    id: row.id,
    title: row.name,
    subtitle: [row.phone, row.business].filter(Boolean).join(" · ") || undefined,
    route: "suppliers",
    exact: false,
    score: 0,
    data: { ...row, balance: allocationsRepo.supplierRemaining(db, id) },
  };
}

function hydrateSale(db: Db, id: number): SearchResult | null {
  const row = salesRepo.getSale(db, id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    type: "sale",
    id: Number(row.id),
    title: `فاتورة بيع #${row.number}`,
    subtitle: (row.customer_name as string | null) ?? undefined,
    number: Number(row.number),
    route: "sales",
    exact: false,
    score: 0,
    data: row,
  };
}

function hydrateRepair(db: Db, id: number): SearchResult | null {
  const row = repairsRepo.getTicket(db, id);
  if (!row) return null;
  return {
    type: "repair",
    id: row.id,
    title: `تذكرة صيانة #${row.number}`,
    subtitle: `${row.customer_name} · ${row.device_model}`,
    number: row.number,
    route: "repairs",
    exact: false,
    score: 0,
    data: row as unknown as Record<string, unknown>,
  };
}

function hydratePurchase(db: Db, id: number): SearchResult | null {
  const row = db
    .prepare(
      `SELECT pi.id, pi.number, pi.invoice_date, pi.total, pi.status, s.name AS supplier_name
         FROM purchase_invoices pi LEFT JOIN suppliers s ON s.id = pi.supplier_id
        WHERE pi.id = ?`,
    )
    .get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  const supplier = typeof row.supplier_name === "string" ? row.supplier_name : "";
  const subtitle = [supplier, row.status === "void" ? "ملغاة" : ""].filter(Boolean).join(" · ");
  return {
    type: "purchase",
    id: Number(row.id),
    title: `فاتورة شراء #${row.number}`,
    ...(subtitle ? { subtitle } : {}),
    number: Number(row.number),
    route: "purchases",
    exact: false,
    score: 0,
    data: row,
  };
}

const HYDRATORS: Record<SearchType, (db: Db, id: number) => SearchResult | null> = {
  product: hydrateProduct,
  phone: hydratePhone,
  customer: hydrateCustomer,
  supplier: hydrateSupplier,
  sale: hydrateSale,
  purchase: hydratePurchase,
  repair: hydrateRepair,
};

function markExact(result: SearchResult, q: string): SearchResult {
  const normalizedTitle = normalizeSearchText(result.title);
  const data = result.data ?? {};
  const exactFields: string[] = [];
  if (result.type === "product") {
    exactFields.push(String(data.barcode ?? ""), String(data.sku ?? ""));
  } else if (result.type === "phone") {
    exactFields.push(String(data.imei ?? ""), String(data.imei2 ?? ""));
  } else if (result.type === "customer" || result.type === "supplier") {
    exactFields.push(String(data.phone ?? ""));
  }
  const exact = exactFields.some((field) => normalizeSearchText(field) === q) ||
    (result.number !== undefined && String(result.number) === q);
  return { ...result, exact };
}

export function search(
  db: Db,
  input: {
    q: string;
    types: SearchType[];
    limit: number;
    sellable?: boolean;
    ctx: SearchContext;
  },
): SearchResult[] {
  const q = normalizeSearchText(input.q);
  if (!q) return [];
  const types = allowedTypes(input.types, input.ctx);
  if (types.length === 0) return [];

  const hitsByType = new Map<SearchType, RawHit[]>();
  if (q.length >= 3) {
    for (const type of types) {
      hitsByType.set(type, ftsForType(db, type, q, input.limit, Boolean(input.sellable)));
    }
  } else {
    for (const type of types) {
      if (type === "sale" || type === "repair" || type === "purchase") continue;
      hitsByType.set(type, prefixForType(db, type, q, input.limit, Boolean(input.sellable)));
    }
  }

  // Digits-only queries also match sale/repair document numbers exactly.
  const digits = numericSearchText(input.q);
  if (digits !== undefined && (types.includes("sale") || types.includes("repair"))) {
    if (types.includes("sale")) {
      const row = db
        .prepare("SELECT id FROM sales_invoices WHERE number = ?")
        .get(Number(digits)) as { id: number } | undefined;
      if (row) {
        const existing = hitsByType.get("sale") ?? [];
        if (!existing.some((hit) => hit.id === row.id))
          existing.unshift({ type: "sale", id: row.id, rank: -1 });
        hitsByType.set("sale", existing.slice(0, input.limit));
      }
    }
    if (types.includes("repair")) {
      const row = db
        .prepare("SELECT id FROM repair_tickets WHERE number = ?")
        .get(Number(digits)) as { id: number } | undefined;
      if (row) {
        const existing = hitsByType.get("repair") ?? [];
        if (!existing.some((hit) => hit.id === row.id))
          existing.unshift({ type: "repair", id: row.id, rank: -1 });
        hitsByType.set("repair", existing.slice(0, input.limit));
      }
    }
  }

  // Purchase invoices are not in search_fts: match by number (digits) or by supplier name.
  if (types.includes("purchase")) {
    const found: RawHit[] = [];
    const purchaseDigits = numericSearchText(input.q);
    if (purchaseDigits !== undefined) {
      const row = db
        .prepare("SELECT id FROM purchase_invoices WHERE number = ?")
        .get(Number(purchaseDigits)) as { id: number } | undefined;
      if (row) found.push({ type: "purchase", id: row.id, rank: -1 });
    }
    const byName = db
      .prepare(
        `SELECT pi.id FROM purchase_invoices pi JOIN suppliers s ON s.id = pi.supplier_id
          WHERE ${sqlNormalize("s.name")} LIKE ?
          ORDER BY pi.invoice_date DESC, pi.id DESC LIMIT ?`,
      )
      .all(`%${q}%`, input.limit) as Array<{ id: number }>;
    for (const row of byName)
      if (!found.some((hit) => hit.id === row.id))
        found.push({ type: "purchase", id: row.id, rank: found.length });
    hitsByType.set("purchase", found.slice(0, input.limit));
  }

  // Technician repair visibility.
  if (!input.ctx.canViewAllRepairs && types.includes("repair")) {
    const hits = hitsByType.get("repair") ?? [];
    const visible: RawHit[] = [];
    for (const hit of hits) {
      const ticket = repairsRepo.getTicket(db, hit.id);
      if (!ticket) continue;
      const technicianId = (ticket as { technician_id?: number | null }).technician_id ?? null;
      if (technicianId === null || technicianId === input.ctx.userId)
        visible.push(hit);
    }
    hitsByType.set("repair", visible);
  }

  const results: SearchResult[] = [];
  for (const type of types) {
    for (const hit of hitsByType.get(type) ?? []) {
      const hydrated = HYDRATORS[type](db, hit.id);
      if (!hydrated) continue;
      const withExact = markExact({ ...hydrated, score: hit.rank }, q);
      results.push(withExact);
    }
  }

  results.sort((a, b) => {
    if (a.exact !== b.exact) return a.exact ? -1 : 1;
    if (a.score !== b.score) return a.score - b.score;
    if (a.type !== b.type) return a.type.localeCompare(b.type);
    return a.id - b.id;
  });

  return results.map((result) => {
    const meta = resultMeta(result);
    return meta ? { ...result, meta } : result;
  });
}
