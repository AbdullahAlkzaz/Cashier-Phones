import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { AppError } from "../src/errors.js";
import { addRepairDeposit, addRepairPart, cancelRepair, createRepair, decideRepairPrice, deliverRepair, getRepairById, requestRepairPrice, setRepairStatus, updateRepair, voidRepairPart } from "../src/services/repairsService.js";
import { printRepairReceipt } from "../src/services/print/printService.js";
import { toRepairReceiptData } from "../src/services/print/receiptData.js";
import { getPublicSettings } from "../src/services/settingsService.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
const sent: Buffer[] = [];
const send = async (_target: unknown, payload: Buffer) => { sent.push(payload); };

beforeEach(async () => {
  sent.length = 0;
  db = openDb(":memory:"); migrate(db);
  db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('receipt_printer_host', '127.0.0.1')").run();
  app = await buildApp({ db, sessions: new OwnerSessions(() => 1_000_000) });
});
afterEach(async () => { await app.close(); db.close(); });

const codeOf = (fn: () => unknown): string => { try { fn(); } catch (e) { return (e as AppError).code; } return "NO_ERROR"; };
const ticket = (estimated?: number) => createRepair(db, { customer_name: "أحمد", customer_phone: "01012345678", device_model: "A15", fault: "شاشة مكسورة", ...(estimated ? { estimated_price: estimated } : {}) } as Parameters<typeof createRepair>[1]).id as number;
const requestIdOf = (detail: Record<string, unknown>) => (detail.price_requests as Array<{ id: number }>).at(-1)!.id;
const labels = (id: number) => (toRepairReceiptData(getPublicSettings(db), getRepairById(db, id)).summaryLines ?? []).map((l) => l.label);
const status = (id: number) => (db.prepare("SELECT status FROM repair_tickets WHERE id = ?").get(id) as { status: string }).status;
const productQty = (id: number) => (db.prepare("SELECT qty FROM products WHERE id = ?").get(id) as { qty: number }).qty;
function addProduct(name: string, cost: number, qty: number): number {
  const id = Number(db.prepare("INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'spare_part', ?, ?, ?)").run(name, cost, cost * 2, qty).lastInsertRowid);
  db.prepare("INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, ?, 'purchase', ?)").run(id, qty, cost);
  db.prepare("INSERT INTO stock_lots(product_id, purchase_item_id, received_at, qty_in, qty_remaining, unit_cost) VALUES (?, NULL, '2026-11-01', ?, ?, ?)").run(id, qty, qty, cost);
  return id;
}

describe("price changes need the customer's approval", () => {
  it("blocks ready and delivery while a request is pending, then applies the approved price", () => {
    const id = ticket(150000);
    addRepairDeposit(db, id, { amount: 50000 });
    setRepairStatus(db, id, "in_progress");
    const requested = requestRepairPrice(db, id, { new_price: 200000, reason: "عطل في البورد" });
    expect(codeOf(() => setRepairStatus(db, id, "ready"))).toBe("REPAIR_PRICE_PENDING");
    expect(codeOf(() => requestRepairPrice(db, id, { new_price: 210000, reason: "x" }))).toBe("REPAIR_PRICE_PENDING");
    expect(codeOf(() => updateRepair(db, id, { final_price: 300000 }))).toBe("REPAIR_PRICE_PENDING");
    expect(getRepairById(db, id).final_price).toBeNull();

    decideRepairPrice(db, id, requestIdOf(requested), { decision: "approve", channel: "phone" });
    expect(getRepairById(db, id)).toMatchObject({ final_price: 200000 });
    expect(codeOf(() => decideRepairPrice(db, id, requestIdOf(requested), { decision: "reject", channel: "phone" }))).toBe("REPAIR_PRICE_REQUEST_DECIDED");
    expect(labels(id)).toEqual(["السعر الأصلي", "السعر بعد التعديل", "المدفوع", "المتبقي"]);

    setRepairStatus(db, id, "ready");
    const second = requestRepairPrice(db, id, { new_price: 220000, reason: "قطعة إضافية" });
    expect(codeOf(() => deliverRepair(db, id, { final_price: 200000 }))).toBe("REPAIR_PRICE_PENDING");
    decideRepairPrice(db, id, requestIdOf(second), { decision: "reject", channel: "in_person", note: "رفض" });
    expect(getRepairById(db, id)).toMatchObject({ final_price: 200000 });
    deliverRepair(db, id, { final_price: 200000 });
    expect(status(id)).toBe("delivered");
  });

  it("refuses prices below what was already paid, and raising the price directly", () => {
    const id = ticket(100000);
    expect(codeOf(() => updateRepair(db, id, { estimated_price: 150000 }))).toBe("REPAIR_PRICE_NEEDS_APPROVAL");
    expect(codeOf(() => requestRepairPrice(db, id, { new_price: 100000, reason: "x" }))).toBe("REPAIR_PRICE_UNCHANGED");
    updateRepair(db, id, { estimated_price: 90000 });
    expect(getRepairById(db, id).estimated_price).toBe(90000);
    addRepairDeposit(db, id, { amount: 50000 });
    expect(codeOf(() => updateRepair(db, id, { estimated_price: 40000 }))).toBe("REPAIR_PRICE_BELOW_PAID");
    expect(codeOf(() => requestRepairPrice(db, id, { new_price: 30000, reason: "x" }))).toBe("REPAIR_PRICE_BELOW_PAID");
  });

  it("works over HTTP: request then decide", async () => {
    const id = ticket(100000);
    const created = await app.inject({ method: "POST", url: `/api/v1/repairs/${id}/price-requests`, payload: { new_price: 150000, reason: "قطعة إضافية" } });
    expect(created.statusCode).toBe(201);
    const body = JSON.parse(created.body);
    expect(body.price_requests[0]).toMatchObject({ status: "pending", old_price: 100000, new_price: 150000 });
    const decided = await app.inject({ method: "POST", url: `/api/v1/repairs/${id}/price-requests/${body.price_requests[0].id}/decide`, payload: { decision: "approve", channel: "message" } });
    expect(decided.statusCode).toBe(200);
    expect(JSON.parse(decided.body)).toMatchObject({ final_price: 150000 });
  });
});

describe("parts that cannot go back to stock", () => {
  it("cannot be returned, and the cancel keeps them consumed while returnable parts go back", () => {
    const screen = addProduct("شاشة", 40000, 5);
    const glue = addProduct("غراء", 1000, 5);
    const id = ticket(100000);
    addRepairPart(db, id, { product_id: screen, qty: 1, non_returnable: true });
    const parts = addRepairPart(db, id, { product_id: glue, qty: 2 }).parts as Array<{ id: number; product_id: number }>;
    const screenPart = parts.find((p) => p.product_id === screen)!.id;
    const gluePart = parts.find((p) => p.product_id === glue)!.id;

    expect(codeOf(() => voidRepairPart(db, id, screenPart))).toBe("REPAIR_PART_NON_RETURNABLE");
    expect(codeOf(() => cancelRepair(db, id, { reason: "x", refund_amount: 0, return_part_ids: [screenPart] }))).toBe("REPAIR_PART_NON_RETURNABLE");
    expect(status(id)).toBe("received");
    expect(productQty(screen)).toBe(4);

    cancelRepair(db, id, { reason: "العميل رفض", refund_amount: 0, return_part_ids: [gluePart] });
    expect(status(id)).toBe("cancelled");
    expect(productQty(screen)).toBe(4);
    expect(productQty(glue)).toBe(5);
    expect(getRepairById(db, id)).toMatchObject({ parts_cost: 40000 });
  });
});

describe("repair receipt shop info", () => {
  it("takes name, phones, footer and the QR from the settings", async () => {
    const set = db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)");
    set.run("shop_name", "محل الاختبار");
    set.run("shop_phone", "01000000000");
    set.run("qr_enabled", "1");
    set.run("qr_value", "https://example.com/shop");
    set.run("qr_caption", "تابعونا");
    const id = ticket(100000);
    const data = toRepairReceiptData(getPublicSettings(db), getRepairById(db, id));
    expect(data.shop).toMatchObject({ name: "محل الاختبار", phone: "01000000000", qrEnabled: true, qrValue: "https://example.com/shop", qrCaption: "تابعونا", warrantyText: "" });
    await printRepairReceipt(db, id, { send });
    expect(sent).toHaveLength(1);
  });
});
