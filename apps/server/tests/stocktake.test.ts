import { describe, expect, it } from "vitest";
import type { Db } from "../src/db/index.js";
import { freshDb } from "../src/testUtils.js";
import * as svc from "../src/services/stocktakeService.js";

const T0 = new Date("2026-12-02T10:00:00.000Z");
const T1 = new Date("2026-12-02T12:00:00.000Z");

function product(db: Db, name: string, cost: number, opts: { active?: number } = {}): number {
  return Number(
    db
      .prepare("INSERT INTO products(name, cost_price, sale_price, is_active) VALUES (?, ?, ?, ?)")
      .run(name, cost, cost * 2, opts.active ?? 1).lastInsertRowid,
  );
}

/** A purchase-like receipt: movement + FIFO lot + projection, as the purchase service leaves it. */
function receive(db: Db, productId: number, qty: number, cost: number, at: string): void {
  db.prepare(
    "INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost, at) VALUES (?, ?, 'purchase', ?, ?)",
  ).run(productId, qty, cost, at);
  db.prepare(
    "INSERT INTO stock_lots(product_id, received_at, qty_in, qty_remaining, unit_cost) VALUES (?, ?, ?, ?, ?)",
  ).run(productId, at, qty, qty, cost);
  db.prepare("UPDATE products SET qty = qty + ? WHERE id = ?").run(qty, productId);
}

/** A sale-like issue after the session opened (movement + projection only is enough here). */
function issue(db: Db, productId: number, qty: number): void {
  db.prepare(
    "INSERT INTO stock_movements(product_id, qty_change, reason, at) VALUES (?, ?, 'sale', '2026-12-02 11:00:00')",
  ).run(productId, -qty);
  db.prepare("UPDATE products SET qty = qty - ? WHERE id = ?").run(qty, productId);
}

function phone(db: Db, imei: string, status = "in_stock", cost = 500_000): number {
  return Number(
    db
      .prepare(
        "INSERT INTO phones(brand, model, imei, condition, cost_price, sale_price, status) VALUES ('Samsung', 'A15', ?, 'new', ?, ?, ?)",
      )
      .run(imei, cost, cost + 100_000, status).lastInsertRowid,
  );
}

const qtyOf = (db: Db, id: number): number =>
  (db.prepare("SELECT COALESCE(SUM(qty_change),0) n FROM stock_movements WHERE product_id=?").get(id) as { n: number }).n;
const projection = (db: Db, id: number): number =>
  (db.prepare("SELECT qty FROM products WHERE id=?").get(id) as { qty: number }).qty;
const statusOf = (db: Db, id: number): string =>
  (db.prepare("SELECT status FROM phones WHERE id=?").get(id) as { status: string }).status;
const movements = (db: Db, id: number) =>
  db.prepare("SELECT qty_change, reason, ref_type, unit_cost FROM stock_movements WHERE product_id=? AND reason='stocktake'").all(id) as Array<{ qty_change: number; reason: string; ref_type: string; unit_cost: number }>;
const lotsLeft = (db: Db, id: number): number[] =>
  (db.prepare("SELECT qty_remaining q FROM stock_lots WHERE product_id=? ORDER BY id").all(id) as { q: number }[]).map((r) => r.q);

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
  return "NO_ERROR";
}

// IMEIs that pass the Luhn check, so they look like real devices.
const IMEI_A = "356938035643809";
const IMEI_B = "490154203237518";
const IMEI_C = "352099001761481";

describe("stocktake: opening a session", () => {
  it("snapshots active products, inactive ones that hold stock, and phones that are in the shop", () => {
    const db = freshDb();
    const active = product(db, "شاحن", 10_000);
    const inactiveWithStock = product(db, "كابل قديم", 5_000, { active: 0 });
    const inactiveEmpty = product(db, "منتج متوقف", 5_000, { active: 0 });
    receive(db, active, 6, 10_000, "2026-12-01 09:00:00");
    receive(db, inactiveWithStock, 2, 5_000, "2026-12-01 09:00:00");
    const inStock = phone(db, IMEI_A);
    const reserved = phone(db, IMEI_B, "reserved");
    phone(db, IMEI_C, "sold");

    const count = svc.openCount(db, { scope: "all" }, T0);
    expect(count.phase).toBe("counting");
    expect(count.summary.products_total).toBe(2);
    expect(count.summary.phones_total).toBe(2);
    const items = db.prepare("SELECT product_id, phone_id, system_qty FROM stock_count_items").all() as Array<{ product_id: number | null; phone_id: number | null; system_qty: number }>;
    expect(items.some((i) => i.product_id === inactiveEmpty)).toBe(false);
    expect(items.find((i) => i.product_id === active)?.system_qty).toBe(6);
    expect(items.find((i) => i.phone_id === inStock)?.system_qty).toBe(1);
    expect(items.find((i) => i.phone_id === reserved)?.system_qty).toBe(1);
    db.close();
  });

  it("respects the scope and allows only one open session", () => {
    const db = freshDb();
    product(db, "شاحن", 10_000);
    phone(db, IMEI_A);
    const phonesOnly = svc.openCount(db, { scope: "phones" }, T0);
    expect(phonesOnly.summary.products_total).toBe(0);
    expect(phonesOnly.summary.phones_total).toBe(1);
    expect(codeOf(() => svc.openCount(db, { scope: "all" }, T0))).toBe("STOCKTAKE_ALREADY_OPEN");
    svc.cancelCount(db, phonesOnly.id, {}, T0);
    expect(svc.openCount(db, { scope: "products" }, T0).summary.phones_total).toBe(0);
    db.close();
  });
});

describe("stocktake: products", () => {
  it("posts a shortage through FIFO (oldest lot first) and keeps the projection in sync", () => {
    const db = freshDb();
    const id = product(db, "شاحن", 12_000);
    receive(db, id, 3, 10_000, "2026-11-01 09:00:00");
    receive(db, id, 3, 14_000, "2026-11-10 09:00:00");
    const { id: countId } = svc.openCount(db, { scope: "products" }, T0);
    svc.countProduct(db, countId, { product_id: id, counted_qty: 4 }, T0);
    svc.closeCounting(db, countId, T0);

    const result = svc.approve(db, countId, { accept_changed_item_ids: [] }, T1);
    expect(result.shortage_units).toBe(2);
    expect(result.shortage_cost).toBe(20_000); // two units from the 10_000 lot
    expect(movements(db, id)).toEqual([{ qty_change: -2, reason: "stocktake", ref_type: "stock_count", unit_cost: 10_000 }]);
    expect(qtyOf(db, id)).toBe(4);
    expect(projection(db, id)).toBe(4);
    expect(lotsLeft(db, id)).toEqual([1, 3]);
    expect(svc.getCount(db, countId).status).toBe("completed");
    db.close();
  });

  it("posts a surplus as a new lot at the current cost price", () => {
    const db = freshDb();
    const id = product(db, "كفر", 8_000);
    receive(db, id, 2, 8_000, "2026-11-01 09:00:00");
    const { id: countId } = svc.openCount(db, { scope: "products" }, T0);
    svc.countProduct(db, countId, { product_id: id, counted_qty: 5 }, T0);
    svc.closeCounting(db, countId, T0);

    const result = svc.approve(db, countId, { accept_changed_item_ids: [] }, T1);
    expect(result.surplus_units).toBe(3);
    expect(result.surplus_cost).toBe(24_000);
    expect(qtyOf(db, id)).toBe(5);
    expect(projection(db, id)).toBe(5);
    expect(lotsLeft(db, id)).toEqual([2, 3]);
    db.close();
  });

  it("never treats an uncounted product as zero", () => {
    const db = freshDb();
    const counted = product(db, "أ", 1_000);
    const skipped = product(db, "ب", 1_000);
    receive(db, counted, 5, 1_000, "2026-11-01 09:00:00");
    receive(db, skipped, 7, 1_000, "2026-11-01 09:00:00");
    const { id: countId } = svc.openCount(db, { scope: "products" }, T0);
    svc.countProduct(db, countId, { product_id: counted, counted_qty: 5 }, T0);
    svc.closeCounting(db, countId, T0);
    const result = svc.approve(db, countId, { accept_changed_item_ids: [] }, T1);
    expect(result.skipped_uncounted).toBe(1);
    expect(qtyOf(db, skipped)).toBe(7);
    expect(movements(db, skipped)).toEqual([]);
    db.close();
  });

  it("holds back an item whose balance moved after opening until the owner accepts it", () => {
    const db = freshDb();
    const id = product(db, "شاحن", 1_000);
    receive(db, id, 10, 1_000, "2026-11-01 09:00:00");
    const { id: countId } = svc.openCount(db, { scope: "products" }, T0);
    svc.countProduct(db, countId, { product_id: id, counted_qty: 7 }, T0);
    issue(db, id, 2); // a sale during the count: balance is now 8, snapshot said 10
    svc.closeCounting(db, countId, T0);

    const reviewed = svc.review(db, countId);
    expect(reviewed.products).toHaveLength(1);
    expect(reviewed.products[0]).toMatchObject({ system_qty: 10, counted_qty: 7, current_qty: 8, delta: -1, changed_since_open: true });

    const held = svc.approve(db, countId, { accept_changed_item_ids: [] }, T1);
    expect(held.skipped_changed).toBe(1);
    expect(qtyOf(db, id)).toBe(8);
    expect(movements(db, id)).toEqual([]);
    db.close();

    const db2 = freshDb();
    const id2 = product(db2, "شاحن", 1_000);
    receive(db2, id2, 10, 1_000, "2026-11-01 09:00:00");
    const { id: countId2 } = svc.openCount(db2, { scope: "products" }, T0);
    svc.countProduct(db2, countId2, { product_id: id2, counted_qty: 7 }, T0);
    issue(db2, id2, 2);
    svc.closeCounting(db2, countId2, T0);
    const itemId = svc.review(db2, countId2).products[0]!.item_id;
    const accepted = svc.approve(db2, countId2, { accept_changed_item_ids: [itemId] }, T1);
    expect(accepted.products_adjusted).toBe(1);
    expect(qtyOf(db2, id2)).toBe(7); // counted - balance now = -1
    db2.close();
  });

  it("rejects counting a product that is not in the session", () => {
    const db = freshDb();
    const id = product(db, "شاحن", 1_000);
    const { id: countId } = svc.openCount(db, { scope: "phones" }, T0);
    expect(codeOf(() => svc.countProduct(db, countId, { product_id: id, counted_qty: 1 }, T0))).toBe("STOCKTAKE_SCOPE");
    db.close();
  });
});

describe("stocktake: phones", () => {
  it("marks a phone nobody scanned as missing and leaves scanned ones alone", () => {
    const db = freshDb();
    const found = phone(db, IMEI_A);
    const lost = phone(db, IMEI_B, "in_stock", 700_000);
    const { id: countId } = svc.openCount(db, { scope: "phones" }, T0);
    expect(svc.scanPhone(db, countId, { imei: IMEI_A }, T0).result).toBe("found");
    expect(svc.scanPhone(db, countId, { imei: IMEI_A }, T0).result).toBe("already_counted");
    svc.closeCounting(db, countId, T0);

    const reviewed = svc.review(db, countId);
    expect(reviewed.phones.found).toBe(1);
    expect(reviewed.phones.not_found.map((p) => p.imei)).toEqual([IMEI_B]);
    expect(reviewed.totals.shortage_value).toBe(700_000);
    expect(statusOf(db, lost)).toBe("in_stock"); // nothing changes before approval

    const result = svc.approve(db, countId, { accept_changed_item_ids: [] }, T1);
    expect(result.phones_missing_marked).toBe(1);
    expect(result.shortage_cost).toBe(700_000);
    expect(statusOf(db, lost)).toBe("missing");
    expect(statusOf(db, found)).toBe("in_stock");
    expect(db.prepare("SELECT COUNT(*) n FROM stock_movements").get()).toEqual({ n: 0 });
    expect((db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='phone.marked_missing'").get() as { n: number }).n).toBe(1);
    db.close();
  });

  it("matches IMEI2, accepts Arabic digits, and rejects a malformed IMEI", () => {
    const db = freshDb();
    const dual = phone(db, IMEI_A);
    db.prepare("UPDATE phones SET imei2 = ? WHERE id = ?").run(IMEI_B, dual);
    const { id: countId } = svc.openCount(db, { scope: "phones" }, T0);
    const arabic = IMEI_B.replace(/\d/g, (d) => String.fromCharCode(0x0660 + Number(d)));
    expect(svc.scanPhone(db, countId, { imei: arabic }, T0).result).toBe("found");
    expect(codeOf(() => svc.scanPhone(db, countId, { imei: "12345" }, T0))).toBe("STOCKTAKE_IMEI_INVALID");
    db.close();
  });

  it("records a sold phone found on the shelf and an unknown IMEI without changing anything", () => {
    const db = freshDb();
    const sold = phone(db, IMEI_A, "sold");
    const { id: countId } = svc.openCount(db, { scope: "phones" }, T0);
    expect(svc.scanPhone(db, countId, { imei: IMEI_A }, T0).result).toBe("not_in_count");
    expect(svc.scanPhone(db, countId, { imei: IMEI_C }, T0).result).toBe("unknown");
    svc.closeCounting(db, countId, T0);

    const reviewed = svc.review(db, countId);
    expect(reviewed.phones.anomalies.map((p) => p.imei)).toEqual([IMEI_A]);
    expect(reviewed.unknown_imeis.map((u) => u.imei)).toEqual([IMEI_C]);

    svc.approve(db, countId, { accept_changed_item_ids: [] }, T1);
    expect(statusOf(db, sold)).toBe("sold");
    expect(db.prepare("SELECT COUNT(*) n FROM phones").get()).toEqual({ n: 1 });
    db.close();
  });

  it("does not mark a phone missing if it was sold after the session opened", () => {
    const db = freshDb();
    const id = phone(db, IMEI_A);
    const { id: countId } = svc.openCount(db, { scope: "phones" }, T0);
    svc.closeCounting(db, countId, T0);
    db.prepare("UPDATE phones SET status='sold' WHERE id=?").run(id);
    const result = svc.approve(db, countId, { accept_changed_item_ids: [] }, T1);
    expect(result.skipped_phone_not_in_stock).toBe(1);
    expect(statusOf(db, id)).toBe("sold");
    db.close();
  });

  it("keeps a missing phone out of sellable stock", () => {
    const db = freshDb();
    const id = phone(db, IMEI_A);
    const { id: countId } = svc.openCount(db, { scope: "phones" }, T0);
    svc.closeCounting(db, countId, T0);
    svc.approve(db, countId, { accept_changed_item_ids: [] }, T1);
    expect(db.prepare("SELECT COUNT(*) n FROM phones WHERE status='in_stock'").get()).toEqual({ n: 0 });
    expect(statusOf(db, id)).toBe("missing");
    db.close();
  });
});

describe("stocktake: lifecycle and safety", () => {
  it("enforces the order: count -> close -> approve, and approves only once", () => {
    const db = freshDb();
    const id = product(db, "شاحن", 1_000);
    receive(db, id, 5, 1_000, "2026-11-01 09:00:00");
    const { id: countId } = svc.openCount(db, { scope: "products" }, T0);
    expect(codeOf(() => svc.approve(db, countId, { accept_changed_item_ids: [] }, T1))).toBe("STOCKTAKE_NOT_IN_REVIEW");
    expect(codeOf(() => svc.review(db, countId))).toBe("STOCKTAKE_NOT_IN_REVIEW");
    svc.countProduct(db, countId, { product_id: id, counted_qty: 4 }, T0);
    svc.closeCounting(db, countId, T0);
    expect(codeOf(() => svc.countProduct(db, countId, { product_id: id, counted_qty: 1 }, T0))).toBe("STOCKTAKE_NOT_COUNTING");
    expect(codeOf(() => svc.closeCounting(db, countId, T0))).toBe("STOCKTAKE_NOT_COUNTING");
    svc.approve(db, countId, { accept_changed_item_ids: [] }, T1);
    expect(codeOf(() => svc.approve(db, countId, { accept_changed_item_ids: [] }, T1))).toBe("STOCKTAKE_NOT_IN_REVIEW");
    expect(movements(db, id)).toHaveLength(1);
    expect(codeOf(() => svc.cancelCount(db, countId, {}, T1))).toBe("STOCKTAKE_NOT_OPEN");
    db.close();
  });

  it("reopening counting undoes only the automatic zeros", () => {
    const db = freshDb();
    phone(db, IMEI_A);
    phone(db, IMEI_B);
    const { id: countId } = svc.openCount(db, { scope: "phones" }, T0);
    svc.scanPhone(db, countId, { imei: IMEI_A }, T0);
    svc.closeCounting(db, countId, T0);
    expect(svc.getCount(db, countId).summary.phones_not_found).toBe(1);
    const reopened = svc.reopenCounting(db, countId);
    expect(reopened.phase).toBe("counting");
    expect(reopened.summary.phones_found).toBe(1);
    expect(reopened.summary.phones_not_found).toBe(0);
    svc.scanPhone(db, countId, { imei: IMEI_B }, T0);
    svc.closeCounting(db, countId, T0);
    expect(svc.review(db, countId).phones.not_found).toHaveLength(0);
    db.close();
  });

  it("rolls everything back if one step of the approval fails", () => {
    const db = freshDb();
    const a = product(db, "أ", 1_000);
    const b = product(db, "ب", 1_000);
    receive(db, a, 5, 1_000, "2026-11-01 09:00:00");
    receive(db, b, 5, 1_000, "2026-11-01 09:00:00");
    const lost = phone(db, IMEI_A);
    const { id: countId } = svc.openCount(db, { scope: "all" }, T0);
    svc.countProduct(db, countId, { product_id: a, counted_qty: 3 }, T0);
    svc.countProduct(db, countId, { product_id: b, counted_qty: 2 }, T0);
    svc.closeCounting(db, countId, T0);
    db.exec(`CREATE TRIGGER z_fail BEFORE INSERT ON stock_movements WHEN NEW.product_id = ${b}
             BEGIN SELECT RAISE(ABORT, 'forced failure'); END;`);
    expect(() => svc.approve(db, countId, { accept_changed_item_ids: [] }, T1)).toThrow(/forced failure/);
    expect(qtyOf(db, a)).toBe(5);
    expect(projection(db, a)).toBe(5);
    expect(lotsLeft(db, a)).toEqual([5]);
    expect(statusOf(db, lost)).toBe("in_stock");
    expect(svc.getCount(db, countId).phase).toBe("review");
    db.close();
  });

  it("lists items with filters and keeps cost columns out of the counting screen", () => {
    const db = freshDb();
    const a = product(db, "شاحن سريع", 1_000);
    product(db, "كابل", 1_000);
    receive(db, a, 3, 1_000, "2026-11-01 09:00:00");
    const { id: countId } = svc.openCount(db, { scope: "products" }, T0);
    svc.countProduct(db, countId, { product_id: a, counted_qty: 2 }, T0);
    const base = { page: 1, pageSize: 50 } as const;
    expect(svc.getItems(db, countId, { ...base, state: "all" }).total).toBe(2);
    expect(svc.getItems(db, countId, { ...base, state: "uncounted" }).total).toBe(1);
    expect(svc.getItems(db, countId, { ...base, state: "differences" }).total).toBe(1);
    expect(svc.getItems(db, countId, { ...base, state: "all", q: "شاحن" }).total).toBe(1);
    const row = svc.getItems(db, countId, { ...base, state: "all" }).items[0]!;
    expect(Object.keys(row).some((key) => key.includes("cost"))).toBe(false);
    db.close();
  });
});
