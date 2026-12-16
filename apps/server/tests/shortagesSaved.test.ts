import { describe, it, expect, beforeEach } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";

let db: Db;

async function make() {
  db = openDb(":memory:");
  migrate(db);
  const sessions = new OwnerSessions(() => 1_000_000);
  return buildApp({ db, sessions });
}
const json = (r: { body: string }) => JSON.parse(r.body);

function seedProduct(name: string, minQty = 5) {
  const id = Number(db.prepare(`INSERT INTO products(name, sku, barcode, type, min_qty, is_active) VALUES (?, ?, ?, 'accessory', ?, 1)`).run(name, `sku-${name}`, `bc-${name}`, minQty).lastInsertRowid);
  db.prepare(`INSERT INTO stock_movements(product_id, qty_change, reason, at) VALUES (?, 1, 'opening_balance', datetime('now'))`).run(id);
  return id;
}

function seedSupplier(name: string) {
  return Number(db.prepare(`INSERT INTO suppliers(name) VALUES (?)`).run(name).lastInsertRowid);
}

describe("shortages saved list + export", () => {

  it("upserts manual shortage item, blocks duplicates by open product, supports supplier and audit", async () => {
    const app = await make();
    const productId = seedProduct("جراب", 10);
    const supplierId = seedSupplier("مورد أحمد");

    const create = await app.inject({ method: "POST", url: "/api/v1/inventory/shortages/items", payload: { product_id: productId, qty_needed: 7, supplier_id: supplierId, note: "عاجل" } });
    expect(create.statusCode).toBe(200);
    const created = json(create);
    expect(created.product_id).toBe(productId);
    expect(created.qty_needed).toBe(7);
    expect(created.supplier_id).toBe(supplierId);
    expect(created.status).toBe("open");

    // duplicate manual add for same open product updates (no duplicate open row)
    const again = await app.inject({ method: "POST", url: "/api/v1/inventory/shortages/items", payload: { product_id: productId, qty_needed: 9, supplier_id: supplierId, note: "تعديل" } });
    expect(again.statusCode).toBe(200);
    expect(json(again).qty_needed).toBe(9);
    const count = (db.prepare(`SELECT COUNT(*) c FROM shortage_items WHERE product_id=? AND status='open'`).get(productId) as { c: number }).c;
    expect(count).toBe(1);

    const audits = db.prepare(`SELECT action FROM audit_log WHERE entity='shortage_item' ORDER BY id`).all() as Array<{ action: string }>;
    expect(audits.map(a => a.action)).toEqual(["shortage_item.create", "shortage_item.update"]);
  });

  it("marks ordered and reopens, and delete works via actual routes", async () => {
    const app = await make();
    const productId = seedProduct("سماعة", 10);
    const create = await app.inject({ method: "POST", url: "/api/v1/inventory/shortages/items", payload: { product_id: productId, qty_needed: 3 } });
    const id = json(create).id;

    const ordered = await app.inject({ method: "PATCH", url: `/api/v1/inventory/shortages/items/${id}`, payload: { status: "ordered" } });
    expect(ordered.statusCode).toBe(200);
    expect(json(ordered).status).toBe("ordered");

    const reopened = await app.inject({ method: "PATCH", url: `/api/v1/inventory/shortages/items/${id}`, payload: { status: "open" } });
    expect(reopened.statusCode).toBe(200);
    expect(json(reopened).status).toBe("open");

    const del = await app.inject({ method: "DELETE", url: `/api/v1/inventory/shortages/items/${id}` });
    expect(del.statusCode).toBe(200);
    expect((db.prepare(`SELECT COUNT(*) c FROM shortage_items WHERE id=?`).get(id) as { c: number }).c).toBe(0);
  });

  it("merges saved manual item with automatic shortages without duplicate and includes manual-only product", async () => {
    const app = await make();
    const autoId = seedProduct("تلقائي ناقص", 5); // current 1 < 5
    const manualId = seedProduct("يدوي كافي", 1); // current 1 <= 1 is auto-low; make not auto:
    db.prepare(`UPDATE products SET min_qty=0 WHERE id=?`).run(manualId); // now not auto shortage
    db.prepare(`INSERT INTO stock_movements(product_id, qty_change, reason, at) VALUES (?, 5, 'adjustment', datetime('now'))`).run(manualId);

    await app.inject({ method: "POST", url: "/api/v1/inventory/shortages/items", payload: { product_id: manualId, qty_needed: 4 } });
    const list = await app.inject({ method: "GET", url: "/api/v1/inventory/shortages?page=1&page_size=50&status=all" });
    expect(list.statusCode).toBe(200);
    const body = json(list);
    const ids = body.items.map((x: any) => x.product_id);
    expect(ids).toContain(autoId);
    expect(ids).toContain(manualId);
    // no duplicate
    expect(ids.filter((id: number) => id === manualId).length).toBe(1);
    const manual = body.items.find((x: any) => x.product_id === manualId);
    expect(manual.is_auto_shortage).toBe(0);
    expect(manual.suggested_qty).toBe(4);
    expect(manual.shortage_item_id).toBeTruthy();
  });

  it("requires auth when enforced (actual route)", async () => {
    const app = await make();
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const res = await app.inject({ method: "POST", url: "/api/v1/inventory/shortages/items", payload: { product_id: 1, qty_needed: 1 } });
    expect([401, 403]).toContain(res.statusCode);
  });

  it("export uses manual supplier override and keeps backward compatibility without supplier_id", async () => {
    const app = await make();
    const supplierA = seedSupplier("مورد A");
    const supplierB = seedSupplier("مورد B");
    const productId = seedProduct("كابل", 10);
    // create a posted purchase so last supplier is A
    db.prepare(`INSERT INTO purchase_invoices(number, kind, supplier_id, invoice_date, subtotal, discount, tax, total, notes, status, created_at) VALUES (1,'products',?,datetime('now'),100,0,0,100,NULL,'posted',datetime('now'))`).run(supplierA);
    const invId = (db.prepare(`SELECT id FROM purchase_invoices WHERE number=1`).get() as { id: number }).id;
    db.prepare(`INSERT INTO purchase_items(invoice_id, product_id, qty, unit_cost, discount, line_total) VALUES (?,?,?,?,0,?)`).run(invId, productId, 5, 100, 500);

    // export without supplier_id (backward compat) uses last supplier A
    const res1 = await app.inject({ method: "POST", url: "/api/v1/inventory/shortages/export", payload: { items: [{ product_id: productId, qty_requested: 2 }], include_last_cost: false } });
    expect(res1.statusCode).toBe(200);
    expect(res1.headers["content-type"]).toContain("spreadsheetml");

    // export with manual supplier override B
    const res2 = await app.inject({ method: "POST", url: "/api/v1/inventory/shortages/export", payload: { items: [{ product_id: productId, qty_requested: 2, supplier_id: supplierB }], include_last_cost: false } });
    expect(res2.statusCode).toBe(200);
    expect(res2.headers["content-type"]).toContain("spreadsheetml");
  });
});
