import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { AppError } from "../src/errors.js";
import { cancelRepair, getRepairById, voidRepairPart } from "../src/services/repairsService.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
const json = (response: { body: string }) => JSON.parse(response.body) as Record<string, any>;

beforeEach(async () => { db = openDb(":memory:"); migrate(db); app = await buildApp({ db, sessions: new OwnerSessions(() => 1_000_000) }); });
afterEach(async () => { await app.close(); db.close(); });

const one = <T,>(sql: string, ...params: unknown[]) => db.prepare(sql).get(...params) as T;
const post = (url: string, payload: Record<string, unknown> = {}) => app.inject({ method: "POST", url, payload });
const get = (url: string) => app.inject({ method: "GET", url });
const codeOf = (fn: () => unknown): string => { try { fn(); } catch (e) { return (e as AppError).code; } return "NO_ERROR"; };
const balance = (code: string) => one<{ n: number }>("SELECT COALESCE(SUM(CASE t.direction WHEN 'in' THEN t.amount ELSE -t.amount END), 0) AS n FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE a.code = ?", code).n;

// sale price = 2 x cost
function addProduct(name: string, cost: number, qty: number): number {
  const id = Number(db.prepare("INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'spare_part', ?, ?, ?)").run(name, cost, cost * 2, qty).lastInsertRowid);
  db.prepare("INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, ?, 'purchase', ?)").run(id, qty, cost);
  db.prepare("INSERT INTO stock_lots(product_id, purchase_item_id, received_at, qty_in, qty_remaining, unit_cost) VALUES (?, NULL, '2026-11-01', ?, ?, ?)").run(id, qty, qty, cost);
  return id;
}
async function create(extra: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const response = await post("/api/v1/repairs", { customer_name: "أحمد", customer_phone: "01012345678", device_model: "A15", fault: "شاشة مكسورة", lock_code: "1234", ...extra });
  expect(response.statusCode).toBe(201);
  return json(response);
}
async function addPart(ticket: number, body: Record<string, unknown>): Promise<Record<string, any>> {
  const response = await post(`/api/v1/repairs/${ticket}/parts`, body);
  expect(response.statusCode).toBe(201);
  return json(response);
}
const productQty = (id: number) => one<{ qty: number }>("SELECT qty FROM products WHERE id = ?", id).qty;
const movementSum = (id: number) => one<{ n: number }>("SELECT COALESCE(SUM(qty_change), 0) AS n FROM stock_movements WHERE product_id = ?", id).n;
const lotRemaining = (id: number) => one<{ n: number }>("SELECT qty_remaining AS n FROM stock_lots WHERE product_id = ?", id).n;
const status = (id: number) => one<{ status: string }>("SELECT status FROM repair_tickets WHERE id = ?", id).status;

describe("repairs", () => {
  it("creates a ticket once per request_id, hides lock_code in the list, shows it in the detail", async () => {
    const first = await create({ request_id: "r-1" });
    const again = await create({ request_id: "r-1" });
    expect(again.id).toBe(first.id);
    expect(first.number).toBe(1);
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM repair_tickets").n).toBe(1);
    const list = json(await get("/api/v1/repairs?status=open"));
    expect(list.total).toBe(1);
    expect(list.items[0]).not.toHaveProperty("lock_code");
    expect(json(await get(`/api/v1/repairs/${first.id}`)).lock_code).toBe("1234");
    expect(json(await get("/api/v1/repairs?search=01012345678")).total).toBe(1);
    expect(json(await get("/api/v1/repairs?search=zzz")).total).toBe(0);
  });

  it("allows only received -> in_progress -> ready", async () => {
    const t = await create();
    expect((await post(`/api/v1/repairs/${t.id}/status`, { status: "ready" })).statusCode).toBe(409);
    expect((await post(`/api/v1/repairs/${t.id}/status`, { status: "in_progress" })).statusCode).toBe(200);
    expect((await post(`/api/v1/repairs/${t.id}/status`, { status: "in_progress" })).statusCode).toBe(409);
    const ready = await post(`/api/v1/repairs/${t.id}/status`, { status: "ready" });
    expect(ready.statusCode).toBe(200);
    expect(json(ready).ready_at).toBeTruthy();
  });

  it("staff see the sale price of a part but never cost or profit", async () => {
    const product = addProduct("شاشة A15", 400, 5);
    const t = await create();
    const view = await addPart(t.id, { product_id: product, qty: 2 });
    expect(view).not.toHaveProperty("parts_cost");
    expect(view).not.toHaveProperty("profit");
    expect(view.parts[0]).not.toHaveProperty("unit_cost");
    expect(view.parts[0]).not.toHaveProperty("cost_total");
    expect(view.parts[0]).toMatchObject({ qty: 2, unit_price: 800 });
    expect(view.parts_price).toBe(1600);
    expect(getRepairById(db, t.id)).toMatchObject({ parts_cost: 800, parts_price: 1600 });
    const detail = json(await get(`/api/v1/repairs/${t.id}`));
    expect(detail).not.toHaveProperty("parts_cost");
    expect(detail.parts[0]).not.toHaveProperty("cost_total");
  });

  it("ignores a cost sent by staff on a part that is not from stock", async () => {
    const t = await create();
    await addPart(t.id, {
      source: "external",
      description: "لحام",
      qty: 1,
      unit_cost: 5000,
      unit_price: 9000,
    });
    expect(one<Record<string, number>>("SELECT cost_total, unit_price FROM repair_parts")).toMatchObject({ cost_total: 0, unit_price: 9000 });
  });

  it("takes a stock part via FIFO; its cost moves to no drawer (A1)", async () => {
    const product = addProduct("شاشة A15", 400, 5);
    const t = await create();
    const view = await addPart(t.id, { product_id: product, qty: 2 });
    expect(productQty(product)).toBe(3);
    expect(movementSum(product)).toBe(3);
    expect(lotRemaining(product)).toBe(3);
    expect(one<Record<string, unknown>>("SELECT qty_change, reason, ref_type FROM stock_movements WHERE reason = 'repair_use'")).toMatchObject({ qty_change: -2, reason: "repair_use", ref_type: "repair_part" });
    expect(balance("repair")).toBe(0);
    expect(balance("shop")).toBe(0);

    expect((await post(`/api/v1/repairs/${t.id}/parts`, { product_id: product, qty: 9 })).statusCode).toBe(409);
    expect(productQty(product)).toBe(3);

    const partId = view.parts[0].id as number;
    expect((await post(`/api/v1/repairs/${t.id}/parts/${partId}/void`)).statusCode).toBeGreaterThanOrEqual(400);
    expect(productQty(product)).toBe(3);

    const voided = voidRepairPart(db, t.id, partId);
    expect(voided.parts_cost).toBe(0);
    expect(productQty(product)).toBe(5);
    expect(movementSum(product)).toBe(5);
    expect(lotRemaining(product)).toBe(5);
    expect(balance("repair")).toBe(0);
    expect(balance("shop")).toBe(0);
    expect(codeOf(() => voidRepairPart(db, t.id, partId))).toBe("REPAIR_PART_NOT_FOUND");
  });

  it("records the three part sources; a customer part moves no stock and no money", async () => {
    const product = addProduct("شاشة A15", 400, 5);
    const t = await create();
    const stock = await addPart(t.id, { product_id: product, qty: 1 });
    expect(stock.parts[0]).toMatchObject({ source: "stock", qty: 1 });

    const customer = await addPart(t.id, {
      source: "customer",
      description: "قطعة مع الجهاز",
      qty: 2,
      unit_cost: 5000,
      unit_price: 9000,
    });
    expect(customer.parts[1]).toMatchObject({
      source: "customer",
      description: "قطعة مع الجهاز",
      qty: 2,
      unit_price: 9000,
    });
    expect(customer.parts[1]).not.toHaveProperty("unit_cost");
    expect(one<{ source: string; unit_cost: number; cost_total: number }>(
      "SELECT source, unit_cost, cost_total FROM repair_parts WHERE id = ?",
      customer.parts[1].id,
    )).toMatchObject({ source: "customer", unit_cost: 0, cost_total: 0 });
    expect(movementSum(product)).toBe(4); // only the stock part moved
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM stock_movements").n).toBe(2); // opening + one repair use
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM transactions").n).toBe(0);

    const external = await addPart(t.id, {
      source: "external",
      description: "قطعة من الخارج",
      qty: 1,
    });
    expect(external.parts[2]).toMatchObject({ source: "external", unit_price: 0 });
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM stock_movements").n).toBe(2);
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM transactions").n).toBe(0);

    const mismatch = await post(`/api/v1/repairs/${t.id}/parts`, {
      source: "customer",
      product_id: product,
      qty: 1,
    });
    expect(mismatch.statusCode).toBe(400);
    expect(json(mismatch).fields).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "source" })]),
    );
  });

  it("locks parts once the ticket is ready", async () => {
    const product = addProduct("بطارية", 300, 3);
    const t = await create();
    await post(`/api/v1/repairs/${t.id}/status`, { status: "in_progress" });
    await post(`/api/v1/repairs/${t.id}/status`, { status: "ready" });
    expect((await post(`/api/v1/repairs/${t.id}/parts`, { product_id: product, qty: 1 })).statusCode).toBe(409);
    expect(productQty(product)).toBe(3);
  });

  it("takes a deposit once per request_id and delivers: pays the rest, closes the ticket", async () => {
    const product = addProduct("شاشة", 400, 5);
    const t = await create();
    await addPart(t.id, { product_id: product, qty: 2 });
    expect((await post(`/api/v1/repairs/${t.id}/deposit`, { amount: 5000, request_id: "d-1" })).statusCode).toBe(201);
    expect((await post(`/api/v1/repairs/${t.id}/deposit`, { amount: 5000, request_id: "d-1" })).statusCode).toBe(201);
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM repair_payments WHERE type = 'deposit'").n).toBe(1);

    expect((await post(`/api/v1/repairs/${t.id}/deliver`, { final_price: 20000 })).statusCode).toBe(409);
    await post(`/api/v1/repairs/${t.id}/status`, { status: "in_progress" });
    await post(`/api/v1/repairs/${t.id}/status`, { status: "ready" });
    expect((await post(`/api/v1/repairs/${t.id}/deliver`, {})).statusCode).toBe(400);
    expect((await post(`/api/v1/repairs/${t.id}/deliver`, { final_price: 3000 })).statusCode).toBe(409);

    const done = await post(`/api/v1/repairs/${t.id}/deliver`, { final_price: 20000 });
    expect(done.statusCode).toBe(200);
    expect(json(done)).toMatchObject({ status: "delivered", final_price: 20000 });
    expect(json(done)).not.toHaveProperty("profit");
    expect(getRepairById(db, t.id)).toMatchObject({ parts_cost: 800, profit: 19200 });
    expect(one<{ amount: number }>("SELECT amount FROM repair_payments WHERE type = 'final'").amount).toBe(15000);
    expect(balance("repair")).toBe(20000);
    expect(balance("shop")).toBe(0);

    expect((await post(`/api/v1/repairs/${t.id}/deliver`, { final_price: 20000 })).statusCode).toBe(409);
    expect((await post(`/api/v1/repairs/${t.id}/deposit`, { amount: 100 })).statusCode).toBe(409);
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM repair_payments WHERE type = 'final'").n).toBe(1);
  });

  it("cancel is owner only; the refund is capped", async () => {
    const t = await create();
    await post(`/api/v1/repairs/${t.id}/deposit`, { amount: 3000 });
    expect((await post(`/api/v1/repairs/${t.id}/cancel`, { reason: "x", refund_amount: 0 })).statusCode).toBeGreaterThanOrEqual(400);
    expect(status(t.id)).toBe("received");
    expect(codeOf(() => cancelRepair(db, t.id, { reason: "x", refund_amount: 5000, return_part_ids: [] }))).toBe("REPAIR_REFUND_TOO_HIGH");
    expect(status(t.id)).toBe("received");
    const cancelled = cancelRepair(db, t.id, { reason: "العميل رفض", refund_amount: 1000, return_part_ids: [] });
    expect(cancelled).toMatchObject({ status: "cancelled", cancel_reason: "العميل رفض" });
    expect(one<{ amount: number }>("SELECT amount FROM repair_payments WHERE type = 'refund'").amount).toBe(1000);
    expect(balance("repair")).toBe(2000);
    expect((await post(`/api/v1/repairs/${t.id}/deposit`, { amount: 100 })).statusCode).toBe(409);
  });

  it("on cancel, the owner picks which parts go back; the others stay consumed and charged to the ticket", async () => {
    const screen = addProduct("شاشة", 400, 5);
    const glue = addProduct("غراء", 100, 5);
    const t = await create();
    const view = await addPart(t.id, { product_id: screen, qty: 1 });
    await addPart(t.id, { product_id: glue, qty: 2 });
    const screenPart = view.parts[0].id as number;

    expect(codeOf(() => cancelRepair(db, t.id, { reason: "x", refund_amount: 0, return_part_ids: [9999] }))).toBe("REPAIR_PART_NOT_FOUND");
    expect(status(t.id)).toBe("received");
    expect(productQty(screen)).toBe(4);

    cancelRepair(db, t.id, { reason: "إلغاء", refund_amount: 0, return_part_ids: [screenPart] });
    expect(productQty(screen)).toBe(5);
    expect(lotRemaining(screen)).toBe(5);
    expect(productQty(glue)).toBe(3);
    expect(getRepairById(db, t.id)).toMatchObject({ status: "cancelled", parts_cost: 200 });
    expect(balance("shop")).toBe(0);
    expect(balance("repair")).toBe(0);
  });
});
