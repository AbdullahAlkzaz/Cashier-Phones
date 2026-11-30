import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { createSaleReturn } from "../src/services/returnsService.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
const json = (response: { body: string }) => JSON.parse(response.body) as Record<string, any>;
const date = "2026-11-18";

beforeEach(async () => {
  db = openDb(":memory:");
  migrate(db);
  app = await buildApp({ db, sessions: new OwnerSessions(() => 1_000_000) });
});
afterEach(async () => {
  await app.close();
  db.close();
});

const idOf = (code: string) => (db.prepare("SELECT id FROM accounts WHERE code = ?").get(code) as { id: number }).id;
const balance = (code: string) =>
  (db.prepare("SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN amount ELSE -amount END), 0) AS n FROM transactions WHERE account_id = ?").get(idOf(code)) as { n: number }).n;
const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

function addWallet(code: string, opts: { service?: boolean; active?: boolean } = {}) {
  db.prepare("INSERT INTO accounts(code, name, type, identifier, is_service, is_active) VALUES (?, ?, 'wallet', ?, ?, ?)").run(
    code,
    `محفظة ${code}`,
    `010${code}`,
    opts.service ? 1 : 0,
    opts.active === false ? 0 : 1,
  );
}
function addProduct(name: string, salePrice: number, qty: number): number {
  const id = Number(db.prepare("INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'accessory', ?, ?, ?)").run(name, Math.floor(salePrice / 2), salePrice, qty).lastInsertRowid);
  if (qty) db.prepare("INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, ?, 'purchase', ?)").run(id, qty, Math.floor(salePrice / 2));
  return id;
}
const line = (product_id: number, qty: number, unit_price: number) => ({ kind: "product", product_id, qty, unit_price });
const sell = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/v1/sales", payload: { kind: "products", invoice_date: date, ...payload } });

describe("split payment on a sale", () => {
  it("posts one shop-business transaction per account and shows them on the invoice", async () => {
    addWallet("w1");
    const charger = addProduct("شاحن", 1850, 5);
    const response = await sell({
      items: [line(charger, 2, 1850)],
      payments: [{ account: "w1", amount: 2000 }, { account: "shop", amount: 1700 }],
    });
    expect(response.statusCode).toBe(201);
    const sale = json(response);
    expect(sale.total).toBe(3700);
    expect(balance("w1")).toBe(2000);
    expect(balance("shop")).toBe(1700);
    const rows = db.prepare("SELECT kind, business_unit FROM transactions WHERE ref_type = 'sales_invoice' AND ref_id = ?").all(sale.id) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r).toMatchObject({ kind: "sale", business_unit: "shop" });
    expect(sale.payments).toMatchObject([{ account: "w1", amount: 2000 }, { account: "shop", amount: 1700 }]);
  });

  it("defaults to the whole amount in the shop drawer", async () => {
    const product = addProduct("جراب", 1200, 3);
    const sale = json(await sell({ items: [line(product, 1, 1200)] }));
    expect(balance("shop")).toBe(1200);
    expect(sale.payments).toMatchObject([{ account: "shop", amount: 1200 }]);
  });

  it("rejects a partial payment without a named customer and saves nothing", async () => {
    addWallet("w1");
    const product = addProduct("جراب", 1200, 3);
    const response = await sell({ items: [line(product, 1, 1200)], payments: [{ account: "w1", amount: 1000 }] });
    expect(response.statusCode).toBe(400);
    // Credit sales are now allowed, but only with a named customer.
    expect(json(response).code).toBe("SALE_CREDIT_REQUIRES_CUSTOMER");
    expect(count("sales_invoices")).toBe(0);
    expect(count("transactions")).toBe(0);
    expect((db.prepare("SELECT qty FROM products WHERE id = ?").get(product) as { qty: number }).qty).toBe(3);
  });

  it("rejects a payment total above the invoice and saves nothing", async () => {
    addWallet("w1");
    const product = addProduct("جراب", 1200, 3);
    const response = await sell({ items: [line(product, 1, 1200)], payments: [{ account: "w1", amount: 1300 }] });
    expect(response.statusCode).toBe(400);
    expect(json(response).code).toBe("PAYMENT_MISMATCH");
    expect(count("sales_invoices")).toBe(0);
    expect(count("transactions")).toBe(0);
  });

  it("rejects the main safe, the repair drawer, service wallets, inactive wallets and unknown accounts", async () => {
    addWallet("svc", { service: true });
    addWallet("off", { active: false });
    const product = addProduct("جراب", 1200, 9);
    for (const account of ["main", "repair", "services", "svc", "off", "nope_1"]) {
      const response = await sell({ items: [line(product, 1, 1200)], payments: [{ account, amount: 1200 }] });
      expect(response.statusCode, account).toBe(400);
      expect(json(response).code, account).toBe("PAYMENT_ACCOUNT_INVALID");
    }
    expect(count("transactions")).toBe(0);
  });

  it("rejects the same account twice", async () => {
    const product = addProduct("جراب", 1200, 3);
    const response = await sell({ items: [line(product, 1, 1200)], payments: [{ account: "shop", amount: 600 }, { account: "shop", amount: 600 }] });
    expect(response.statusCode).toBe(400);
    expect(json(response).code).toBe("PAYMENT_DUPLICATE_ACCOUNT");
  });
});

describe("sale return refund", () => {
  it("pays the refund out of the chosen account", async () => {
    addWallet("w1");
    const product = addProduct("شاحن", 1500, 5);
    const sale = json(await sell({ items: [line(product, 1, 1500)], payments: [{ account: "w1", amount: 1500 }] }));
    const itemId = (db.prepare("SELECT id FROM sales_items WHERE invoice_id = ?").get(sale.id) as { id: number }).id;
    createSaleReturn(db, {
      sales_invoice_id: sale.id,
      return_date: date,
      items: [{ sales_item_id: itemId, qty: 1, restock: true }],
      payments: [{ account: "w1", amount: 1500 }],
    });
    expect(balance("w1")).toBe(0);
    expect(db.prepare("SELECT direction, business_unit FROM transactions WHERE kind = 'sale_return'").get()).toMatchObject({ direction: "out", business_unit: "shop" });
  });
});

describe("repair deposit and delivery", () => {
  const open = async () => {
    const response = await app.inject({ method: "POST", url: "/api/v1/repairs", payload: { customer_name: "أحمد", customer_phone: "01000000000", device_model: "Galaxy A15", fault: "شاشة" } });
    expect(response.statusCode).toBe(201);
    return json(response).id as number;
  };

  it("splits a deposit, keeps the request id on one payment row, and is idempotent", async () => {
    addWallet("w1");
    const id = await open();
    const payload = { request_id: "dep-1", amount: 5000, payments: [{ account: "w1", amount: 2000 }, { account: "repair", amount: 3000 }] };
    expect((await app.inject({ method: "POST", url: `/api/v1/repairs/${id}/deposit`, payload })).statusCode).toBe(201);
    expect((await app.inject({ method: "POST", url: `/api/v1/repairs/${id}/deposit`, payload })).statusCode).toBe(201);
    expect(balance("w1")).toBe(2000);
    expect(balance("repair")).toBe(3000);
    expect((db.prepare("SELECT SUM(amount) AS n, COUNT(*) AS c FROM repair_payments WHERE ticket_id = ? AND type = 'deposit'").get(id) as Record<string, number>)).toMatchObject({ n: 5000, c: 2 });
    for (const r of db.prepare("SELECT business_unit FROM transactions WHERE kind = 'repair_deposit'").all() as Array<{ business_unit: string }>) expect(r.business_unit).toBe("repair");
  });

  it("rejects a deposit whose split does not add up", async () => {
    const id = await open();
    const response = await app.inject({ method: "POST", url: `/api/v1/repairs/${id}/deposit`, payload: { amount: 5000, payments: [{ account: "repair", amount: 4000 }] } });
    expect(response.statusCode).toBe(400);
    expect(json(response).code).toBe("PAYMENT_MISMATCH");
    expect(count("transactions")).toBe(0);
  });

  it("splits the delivery balance and rejects a wrong total", async () => {
    addWallet("w1");
    const id = await open();
    await app.inject({ method: "POST", url: `/api/v1/repairs/${id}/deposit`, payload: { amount: 5000 } });
    db.prepare("UPDATE repair_tickets SET status = 'ready', final_price = 10000 WHERE id = ?").run(id);
    const wrong = await app.inject({ method: "POST", url: `/api/v1/repairs/${id}/deliver`, payload: { payments: [{ account: "w1", amount: 4000 }] } });
    expect(wrong.statusCode).toBe(400);
    expect(json(wrong).code).toBe("PAYMENT_MISMATCH");
    const ok = await app.inject({ method: "POST", url: `/api/v1/repairs/${id}/deliver`, payload: { payments: [{ account: "w1", amount: 2000 }, { account: "repair", amount: 3000 }] } });
    expect(ok.statusCode).toBe(200);
    expect(balance("w1")).toBe(2000);
    expect(balance("repair")).toBe(8000);
  });
});

describe("staff drawer deposit", () => {
  const deposit = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/v1/accounts/deposits", payload });
  const seed = (code: string, amount: number) =>
    db.prepare("INSERT INTO transactions(account_id, direction, amount, kind) VALUES (?, 'in', ?, 'sale')").run(idOf(code), amount);

  it("moves drawer cash to the main safe without exposing balances", async () => {
    seed("shop", 10000);
    const response = await deposit({ from: "shop", amount: 4000, note: "توريد" });
    expect(response.statusCode).toBe(201);
    expect(json(response)).toEqual({ from: "shop", to: "main", amount: 4000, number: 1 });
    expect(db.prepare("SELECT number, from_account, amount FROM cash_deposits").get()).toEqual({
      number: 1,
      from_account: "shop",
      amount: 4000,
    });
    expect(balance("shop")).toBe(6000);
    expect(balance("main")).toBe(4000);
  });

  it("refuses more than the drawer holds, and any account but the two drawers", async () => {
    seed("shop", 1000);
    const over = await deposit({ from: "shop", amount: 5000 });
    expect(over.statusCode).toBe(409);
    expect(json(over).code).toBe("DEPOSIT_EXCEEDS_DRAWER");
    expect((await deposit({ from: "main", amount: 100 })).statusCode).toBe(400);
    expect((await deposit({ from: "services", amount: 100 })).statusCode).toBe(400);
    expect(balance("main")).toBe(0);
  });

  it("keeps every other transfer owner-only", async () => {
    seed("main", 5000);
    const response = await app.inject({ method: "POST", url: "/api/v1/accounts/transfers", payload: { from: "main", to: "shop", amount: 1000 } });
    expect(response.statusCode).toBeGreaterThanOrEqual(400);
    expect(balance("main")).toBe(5000);
    expect(balance("shop")).toBe(0);
  });
});

describe("payment methods for staff", () => {
  const list = async (url: string) => {
    const response = await app.inject({ method: "GET", url });
    expect(response.statusCode).toBe(200);
    return JSON.parse(response.body) as Array<Record<string, unknown>>;
  };

  it("puts the activity drawer first, then plain wallets, and never shows balances or hidden accounts", async () => {
    addWallet("w1");
    addWallet("svc", { service: true });
    addWallet("off", { active: false });
    const repair = await list("/api/v1/accounts/payment-methods?unit=repair");
    expect(repair.map((m) => m.code)).toEqual(["repair", "w1"]);
    const shop = await list("/api/v1/accounts/payment-methods");
    expect(shop.map((m) => m.code)).toEqual(["shop", "w1"]);
    for (const m of shop) expect(Object.keys(m).sort()).toEqual(["brand", "code", "holder_name", "identifier", "name", "type"]);
  });

  it("rejects an unknown activity", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/accounts/payment-methods?unit=main" });
    expect(response.statusCode).toBe(400);
  });
});
