import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { RequestContext } from "../src/auth/requestContext.js";
import { DevicesService } from "../src/services/devicesService.js";
import { UserSessions } from "../src/services/userSessionsService.js";
import { UsersService } from "../src/services/usersService.js";
import { replaceUserPermissions } from "../src/repositories/authRepository.js";
import * as authService from "../src/services/authService.js";
import { setRequestAuth } from "../src/auth/requestContext.js";
import type { FastifyRequest } from "fastify";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
const json = (r: { body: string }) => JSON.parse(r.body) as Record<string, any>;
const DAY = "2026-11-29";

let ownerHeaders: Record<string, string>;
let lanKey: string;
let clockMs: number;
beforeEach(async () => {
  db = openDb(":memory:");
  migrate(db);
  clockMs = Date.UTC(2026, 10, 29, 10);
  const sessions = new OwnerSessions(() => 1_000_000);
  app = await buildApp({ db, sessions, authClock: () => clockMs });
  ({ lanKey } = await authService.setupOwner(db, "superpass1"));
  ownerHeaders = { "x-owner-token": sessions.create().token };
});
afterEach(async () => {
  await app.close();
  db.close();
});

function customer(name: string, phone: string): number {
  return Number(db.prepare("INSERT INTO customers(name, phone) VALUES (?, ?)").run(name, phone).lastInsertRowid);
}

/** Seed posted invoices directly; dashboard is strictly read-only. */
function invoice(opts: {
  number: number;
  date: string;
  total: number;
  cost: number;
  customer_id?: number;
  created_by?: number | null;
}): number {
  const id = Number(
    db.prepare(`INSERT INTO sales_invoices(number, kind, customer_id, invoice_date, subtotal, total, status, created_by)
      VALUES (?, 'products', ?, ?, ?, ?, 'posted', ?)`)
      .run(opts.number, opts.customer_id ?? null, opts.date, opts.total, opts.total, opts.created_by ?? null).lastInsertRowid,
  );
  const productId = Number(db.prepare("INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'accessory', ?, ?, 0)").run(`صنف ${opts.number}`, opts.cost, opts.total).lastInsertRowid);
  db.prepare(`INSERT INTO sales_items(invoice_id, product_id, qty, unit_price, unit_cost, cost_total, line_total)
    VALUES (?, ?, 1, ?, ?, ?, ?)`).run(id, productId, opts.total, opts.cost, opts.cost, opts.total);
  return id;
}

function accountId(code: string): number {
  const account = db.prepare("SELECT id FROM accounts WHERE code = ?").get(code) as { id: number } | undefined;
  return account?.id ?? Number(db.prepare("INSERT INTO accounts(code, name, type) VALUES (?, ?, 'instapay')").run(code, code).lastInsertRowid);
}

/** Both a transaction and its allocation exist (migration 0015 backfill shape). */
function payment(invoiceId: number, amount: number, code = "shop") {
  const tx = db.prepare(`INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, business_unit, at)
    VALUES (?, 'in', ?, 'sale', 'sales_invoice', ?, 'shop', ?)`).run(accountId(code), amount, invoiceId, `${DAY} 10:00:00`);
  db.prepare(`INSERT INTO payment_allocations(party_type, doc_type, doc_id, transaction_id, amount, at)
    VALUES ('customer', 'sales_invoice', ?, ?, ?, ?)`).run(invoiceId, Number(tx.lastInsertRowid), amount, `${DAY} 10:00:00`);
}

/** New invoices after migration 0015 only have the at-sale transaction. */
function paymentTxOnly(invoiceId: number, amount: number, code = "shop") {
  db.prepare(`INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, business_unit, at)
    VALUES (?, 'in', ?, 'sale', 'sales_invoice', ?, 'shop', ?)`).run(accountId(code), amount, invoiceId, `${DAY} 10:00:00`);
}

/** A later collection: its own transaction plus an allocation, never a sale document transaction. */
function laterPayment(invoiceId: number, amount: number, code = "shop") {
  const tx = db.prepare(`INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, business_unit, at)
    VALUES (?, 'in', ?, 'sale', 'customer_payment', ?, 'shop', ?)`).run(accountId(code), amount, invoiceId, `${DAY} 11:00:00`);
  db.prepare(`INSERT INTO payment_allocations(party_type, doc_type, doc_id, transaction_id, amount, at)
    VALUES ('customer', 'sales_invoice', ?, ?, ?, ?)`).run(invoiceId, Number(tx.lastInsertRowid), amount, `${DAY} 11:00:00`);
}

function sellableProduct(name: string, salePrice: number): number {
  const id = Number(db.prepare("INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'accessory', ?, ?, 2)").run(name, Math.floor(salePrice / 2), salePrice).lastInsertRowid);
  db.prepare("INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, 2, 'purchase', ?)").run(id, Math.floor(salePrice / 2));
  db.prepare("INSERT INTO stock_lots(product_id, purchase_item_id, received_at, qty_in, qty_remaining, unit_cost) VALUES (?, NULL, ?, 2, 2, ?)").run(id, DAY, Math.floor(salePrice / 2));
  return id;
}

async function grantStaff(permissions: string[]): Promise<{ headers: Record<string, string>; userId: number }> {
  const users = new UsersService(db);
  const devices = new DevicesService(db);
  const sessions = new UserSessions(db);
  const user = await users.create({ name: "كاشير اليوم", role: "cashier", pin: "1234" }, {});
  replaceUserPermissions(db, user.id, permissions);
  const code = devices.createPairingCode("cashier_pc", {});
  const paired = devices.pair({ code: code.code, name: "الجهاز", lanKey }, true, {});
  const session = sessions.create(user.id, paired.device_id);
  return {
    userId: user.id,
    headers: { "x-device-token": paired.token, "x-session-token": session.token },
  };
}

describe("sales dashboard — read-only list", () => {
  it("returns payment, seller, profit and return fields from one list query", async () => {
    const c = customer("أحمد", "01012345678");
    const id = invoice({ number: 1, date: DAY, total: 25000, cost: 15000, customer_id: c });
    payment(id, 10000, "shop");
    payment(id, 5000, "instapay");
    db.prepare(`INSERT INTO sales_returns(number, sales_invoice_id, customer_id, return_date, subtotal, total_refund, debt_reduction, reason, created_by)
      VALUES (1, ?, ?, ?, 2000, 2000, 1000, 'عيب', NULL)`).run(id, c, DAY);
    db.prepare(`INSERT INTO sales_return_items(return_id, sales_item_id, product_id, qty, unit_refund, unit_cost, line_total)
      SELECT 1, si.id, si.product_id, 1, 2000, 7500, 2000 FROM sales_items si WHERE si.invoice_id = ?`).run(id);
    db.prepare("UPDATE sales_items SET qty = 2, unit_cost = 7500, cost_total = 15000 WHERE invoice_id = ?").run(id);
    const res = await app.inject({ url: "/api/v1/sales/dashboard", headers: ownerHeaders });
    expect(res.statusCode).toBe(200);
    const row = json(res).items[0];
    expect(row).toMatchObject({
      number: 1,
      customer_name: "أحمد",
      customer_phone: "01012345678",
      paid: 15000,
      returned_debt: 1000,
      remaining: 9000,
      return_status: "partial",
      item_count: 1,
      profit: 15500,
    });
    expect(row.payment_methods).toContain("shop:10000");
    expect(row.payment_methods).toContain("instapay:5000");
  });

  it("filters by IMEI, kind, payment method and return, newest first with pagination", async () => {
    const phoneId = Number(db.prepare("INSERT INTO phones(brand, model, imei, condition, cost_price, sale_price, status) VALUES ('Apple','15','490154203237518','new',60000,90000,'sold')").run().lastInsertRowid);
    const phone = invoice({ number: 2, date: DAY, total: 90000, cost: 60000 });
    db.prepare("DELETE FROM sales_items WHERE invoice_id = ?").run(phone);
    db.prepare(`INSERT INTO sales_items(invoice_id, product_id, phone_id, qty, unit_price, unit_cost, cost_total, line_total)
      VALUES (?, NULL, ?, 1, 90000, 60000, 60000, 90000)`).run(phone, phoneId);
    const earlier = invoice({ number: 1, date: "2026-11-28", total: 5000, cost: 3000 });
    payment(earlier, 5000);
    const imei = await app.inject({ url: "/api/v1/sales/dashboard?search=490154203237518", headers: ownerHeaders });
    expect(json(imei).items.map((r: any) => r.number)).toEqual([2]);
    const byKind = await app.inject({ url: "/api/v1/sales/dashboard?kind=phones", headers: ownerHeaders });
    expect(json(byKind).items.map((r: any) => r.number)).toEqual([2]);
    const byMethod = await app.inject({ url: "/api/v1/sales/dashboard?payment_method=shop", headers: ownerHeaders });
    expect(json(byMethod).items.map((r: any) => r.number)).toEqual([1]);
    const byReturn = await app.inject({ url: "/api/v1/sales/dashboard?return_filter=has_return", headers: ownerHeaders });
    expect(json(byReturn).total).toBe(0);
    const paged = await app.inject({ url: "/api/v1/sales/dashboard?page=1&page_size=1", headers: ownerHeaders });
    expect(json(paged).items.map((r: any) => r.number)).toEqual([2]);
  });

  it("فلتر حالة السداد يعمل على الباقي المحسوب مع ترقيم صحيح", async () => {
    const c = customer("عميل الحالة", "01000000001");
    const paid = invoice({ number: 1, date: DAY, total: 5000, cost: 2000, customer_id: c });
    paymentTxOnly(paid, 5000);
    const partial = invoice({ number: 2, date: "2026-11-28", total: 10000, cost: 4000, customer_id: c });
    paymentTxOnly(partial, 4000);
    const unpaid = invoice({ number: 3, date: "2026-11-27", total: 7000, cost: 3000, customer_id: c });
    const viaReturn = invoice({ number: 4, date: "2026-11-26", total: 12000, cost: 5000, customer_id: c });
    paymentTxOnly(viaReturn, 7000);
    db.prepare(`INSERT INTO sales_returns(number, sales_invoice_id, customer_id, return_date, subtotal, total_refund, debt_reduction, reason, created_by)
      VALUES (1, ?, ?, ?, 5000, 5000, 5000, 'عيب', NULL)`).run(viaReturn, c, DAY);

    const cases: Array<[string, number[]]> = [
      ["paid", [1, 4]],
      ["partial", [2]],
      ["unpaid", [3]],
    ];
    for (const [status, numbers] of cases) {
      const res = await app.inject({ url: `/api/v1/sales/dashboard?payment_status=${status}`, headers: ownerHeaders });
      expect(res.statusCode).toBe(200);
      expect(json(res).items.map((r: any) => r.number)).toEqual(numbers);
      expect(json(res).total).toBe(numbers.length);
      expect(json(res).items.every((r: any) => r.payment_status === status)).toBe(true);
    }
    const first = await app.inject({ url: "/api/v1/sales/dashboard?payment_status=paid&page=1&page_size=1", headers: ownerHeaders });
    const second = await app.inject({ url: "/api/v1/sales/dashboard?payment_status=paid&page=2&page_size=1", headers: ownerHeaders });
    expect(json(first).items.map((r: any) => r.number)).toEqual([1]);
    expect(json(second).items.map((r: any) => r.number)).toEqual([4]);
    expect(json(first).total).toBe(2);
    expect(json(second).total).toBe(2);
  });

  it("فلتر الدفع يستخدم الحساب الفعلي ويشمل الدفع اللاحق والدفع المختلط", async () => {
    const mixed = invoice({ number: 1, date: DAY, total: 30000, cost: 12000 });
    paymentTxOnly(mixed, 10000, "shop");
    laterPayment(mixed, 20000, "instapay_test");
    const cashOnly = invoice({ number: 2, date: "2026-11-28", total: 5000, cost: 2000 });
    paymentTxOnly(cashOnly, 5000, "shop");

    const cash = await app.inject({ url: "/api/v1/sales/dashboard?payment_method=shop", headers: ownerHeaders });
    const wallet = await app.inject({ url: "/api/v1/sales/dashboard?payment_method=instapay_test", headers: ownerHeaders });
    expect(json(cash).items.map((r: any) => r.number)).toEqual([1, 2]);
    expect(json(wallet).items.map((r: any) => r.number)).toEqual([1]);
  });

  it("فلتر التصنيف والهواتف يعمل مع الفواتير متعددة الأصناف", async () => {
    const cat1 = Number(db.prepare("INSERT INTO categories(name) VALUES ('هاتف')").run().lastInsertRowid);
    const cat2 = Number(db.prepare("INSERT INTO categories(name) VALUES ('إكسسوارات')").run().lastInsertRowid);
    const onlyFirst = invoice({ number: 1, date: DAY, total: 10000, cost: 4000 });
    db.prepare("UPDATE products SET category_id = ? WHERE name = ?").run(cat1, "صنف 1");
    const onlySecond = invoice({ number: 2, date: "2026-11-28", total: 20000, cost: 8000 });
    db.prepare("UPDATE products SET category_id = ? WHERE name = ?").run(cat2, "صنف 2");
    const both = invoice({ number: 3, date: "2026-11-27", total: 30000, cost: 12000 });
    db.prepare("UPDATE products SET category_id = ? WHERE name = ?").run(cat1, "صنف 3");
    const extra = Number(db.prepare("INSERT INTO products(name, type, category_id, cost_price, sale_price, qty) VALUES ('إضافة', 'accessory', ?, 2000, 5000, 0)").run(cat2).lastInsertRowid);
    db.prepare("INSERT INTO sales_items(invoice_id, product_id, qty, unit_price, unit_cost, cost_total, line_total) VALUES (?, ?, 1, 5000, 2000, 2000, 5000)").run(both, extra);

    const first = await app.inject({ url: `/api/v1/sales/dashboard?category_id=${cat1}`, headers: ownerHeaders });
    const second = await app.inject({ url: `/api/v1/sales/dashboard?category_id=${cat2}`, headers: ownerHeaders });
    expect(json(first).items.map((r: any) => r.number)).toEqual([1, 3]);
    expect(json(second).items.map((r: any) => r.number)).toEqual([2, 3]);

    const phoneId = Number(db.prepare("INSERT INTO phones(brand, model, imei, condition, cost_price, sale_price, status) VALUES ('Apple','15','490154203237518','new',6000,9000,'sold')").run().lastInsertRowid);
    db.prepare("INSERT INTO sales_items(invoice_id, product_id, phone_id, qty, unit_price, unit_cost, cost_total, line_total) VALUES (?, NULL, ?, 1, 9000, 6000, 6000, 9000)").run(onlyFirst, phoneId);
    const phones = await app.inject({ url: "/api/v1/sales/dashboard?has_phone=1", headers: ownerHeaders });
    expect(json(phones).items.map((r: any) => r.number)).toEqual([1]);
  });

  it("قائمة الخيارات تأتي من الحسابات والتصنيفات الفعلية", async () => {
    db.prepare("INSERT INTO categories(name) VALUES ('إكسسوارات')").run();
    const res = await app.inject({ url: "/api/v1/sales/dashboard/filters", headers: ownerHeaders });
    expect(res.statusCode).toBe(200);
    expect(json(res).payment_methods).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "shop", name: "خزنة المحل" })]),
    );
    expect(json(res).categories).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "إكسسوارات" })]),
    );
  });

  it("does not expose profit when auth is enforced and view.cost is absent", async () => {
    const staff = await grantStaff(["tab.sales.list", "page.sales"]);
    invoice({ number: 1, date: DAY, total: 10000, cost: 9000, created_by: staff.userId });
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();
    const res = await app.inject({ url: "/api/v1/sales/dashboard", headers: staff.headers });
    expect(res.statusCode).toBe(200);
    expect(JSON.stringify(json(res))).not.toMatch(/"profit"|cost/);
    expect(json(res).items[0].remaining).toBe(10000);
  });

  it("restricts a non-owner to own invoices from today in Cairo", async () => {
    const staff = await grantStaff(["tab.sales.list", "page.sales"]);
    const own = invoice({ number: 1, date: DAY, total: 10000, cost: 6000, created_by: staff.userId });
    const other = invoice({ number: 2, date: DAY, total: 20000, cost: 12000, created_by: staff.userId + 123 });
    const old = invoice({ number: 3, date: "2026-11-28", total: 30000, cost: 18000, created_by: staff.userId });
    const res = await app.inject({ url: `/api/v1/sales/dashboard?date_from=2026-01-01&date_to=2026-12-31`, headers: staff.headers });
    expect(json(res).items.map((r: any) => r.id)).toEqual([own]);
    expect(json(res).items.map((r: any) => r.id)).not.toContain(other);
    expect(json(res).items.map((r: any) => r.id)).not.toContain(old);
    const summary = await app.inject({ url: "/api/v1/sales/dashboard/summary", headers: staff.headers });
    expect(json(summary)).toMatchObject({ day_sales: 10000, day_count: 1, month_sales: 0, month_profit: 0, month_returns: 0, customer_due: 0 });
  });

  it("serves returns and sellers for the dashboard", async () => {
    const id = invoice({ number: 1, date: DAY, total: 5000, cost: 3000 });
    db.prepare(`INSERT INTO sales_returns(number, sales_invoice_id, return_date, subtotal, total_refund, reason) VALUES (7, ?, ?, 5000, 5000, 'تلف')`).run(id, DAY);
    const returns = await app.inject({ url: "/api/v1/sales/dashboard/returns?search=7", headers: ownerHeaders });
    expect(json(returns).items[0]).toMatchObject({ number: 7, invoice_number: 1, total_refund: 5000, reason: "تلف" });
    const sellers = await app.inject({ url: "/api/v1/sales/dashboard/sellers", headers: ownerHeaders });
    expect(Array.isArray(json(sellers))).toBe(true);
  });

  it("يستخدم ساعة القاهرة المحقونة: بيع أمس لا يظهر في اليوم ولا للموظف", async () => {
    // 23:30 UTC on 28 Nov is already 29 Nov in Cairo (UTC+2).
    clockMs = Date.UTC(2026, 10, 28, 23, 30);
    const staff = await grantStaff(["tab.sales.list", "page.sales"]);
    const yesterday = invoice({ number: 1, date: "2026-11-28", total: 916000, cost: 500000, created_by: staff.userId });

    const ownerSummary = await app.inject({ url: "/api/v1/sales/dashboard/summary", headers: ownerHeaders });
    expect(json(ownerSummary)).toMatchObject({ day_sales: 0, day_count: 0, month_sales: 916000 });

    const staffList = await app.inject({ url: "/api/v1/sales/dashboard", headers: staff.headers });
    expect(json(staffList).items.map((r: any) => r.id)).not.toContain(yesterday);
    const staffSummary = await app.inject({ url: "/api/v1/sales/dashboard/summary", headers: staff.headers });
    expect(json(staffSummary)).toMatchObject({ day_sales: 0, day_count: 0, month_sales: 0 });
  });

  it("يحسب الربح من مجاميع مستقلة: صنفان ودفعتان ومرتجع جزئي", async () => {
    const id = invoice({ number: 1, date: DAY, total: 50000, cost: 10000 });
    // Second line: cost_total is already the line cost (2 × 2500 = 5000).
    const secondProduct = Number(db.prepare("INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'accessory', ?, ?, 0)").run("صنف ثانٍ", 2500, 10000).lastInsertRowid);
    db.prepare(`INSERT INTO sales_items(invoice_id, product_id, qty, unit_price, unit_cost, cost_total, line_total)
      VALUES (?, ?, 2, 10000, 2500, 5000, 20000)`).run(id, secondProduct);
    payment(id, 20000, "shop");
    payment(id, 10000, "instapay");
    db.prepare(`INSERT INTO sales_returns(number, sales_invoice_id, return_date, subtotal, total_refund, debt_reduction, reason)
      VALUES (1, ?, ?, 10000, 10000, 0, 'عيب')`).run(id, DAY);
    db.prepare(`INSERT INTO sales_return_items(return_id, sales_item_id, product_id, qty, unit_refund, unit_cost, line_total)
      SELECT 1, id, product_id, 1, 10000, 8000, 10000 FROM sales_items WHERE invoice_id = ? LIMIT 1`).run(id);

    const list = await app.inject({ url: "/api/v1/sales/dashboard", headers: ownerHeaders });
    // Returned line: cost_total 10,000 for qty 1, so the exact return cost is 10,000
    // (unit_cost 8,000 is only a rounded average and is not used when cost_total exists).
    // Profit = (50,000 − 10,000) − (15,000 − 10,000) = 35,000.
    expect(json(list).items[0].profit).toBe(35000);
    const summary = await app.inject({ url: "/api/v1/sales/dashboard/summary", headers: ownerHeaders });
    expect(json(summary)).toMatchObject({ month_sales: 50000, month_returns: 10000, month_profit: 35000 });
  });

  it("نقدي كامل بمعاملة بلا تخصيص: المدفوع من المعاملة والباقي صفر", async () => {
    const id = invoice({ number: 1, date: DAY, total: 10000, cost: 6000 });
    paymentTxOnly(id, 10000);
    const row = json(await app.inject({ url: "/api/v1/sales/dashboard", headers: ownerHeaders })).items[0];
    expect(row).toMatchObject({ paid: 10000, remaining: 0, payment_status: "paid" });
    expect(row.payment_methods).toContain("shop:10000");
  });

  it("السداد اللاحق يقلل الباقي ولا يُعدّ المعاملة الأصلية مرتين", async () => {
    const c = customer("عميل دين", "01000000000");
    const id = invoice({ number: 1, date: DAY, total: 10000, cost: 6000, customer_id: c });
    paymentTxOnly(id, 4000); // no allocation row — the current production shape
    payment(id, 3000); // legacy shape: transaction + allocation for the same original payment

    const before = json(await app.inject({ url: "/api/v1/sales/dashboard", headers: ownerHeaders })).items[0];
    expect(before).toMatchObject({ paid: 7000, remaining: 3000 });
    const beforeSummary = json(await app.inject({ url: "/api/v1/sales/dashboard/summary", headers: ownerHeaders }));
    expect(beforeSummary.customer_due).toBe(3000);

    laterPayment(id, 2000);
    const after = json(await app.inject({ url: "/api/v1/sales/dashboard", headers: ownerHeaders })).items[0];
    expect(after).toMatchObject({ paid: 9000, remaining: 1000, payment_status: "partial" });
    const afterSummary = json(await app.inject({ url: "/api/v1/sales/dashboard/summary", headers: ownerHeaders }));
    expect(afterSummary.customer_due).toBe(1000);
  });

  it("فاتورة ومرتجع بجلسة موظف يُسجَّلان باسمه ويظهران في فواتيره", async () => {
    const staff = await grantStaff(["action.sale.create", "action.sale.return", "tab.sales.list", "page.sales"]);
    const product = sellableProduct("شاحن الموظف", 5000);
    const saleRes = await app.inject({
      method: "POST",
      url: "/api/v1/sales",
      headers: staff.headers,
      payload: {
        request_id: "sale-staff-dashboard",
        kind: "products",
        invoice_date: DAY,
        items: [{ kind: "product", product_id: product, qty: 1, unit_price: 5000 }],
      },
    });
    expect(saleRes.statusCode).toBe(201);
    const invoiceId = json(saleRes).id as number;
    expect(db.prepare("SELECT created_by FROM sales_invoices WHERE id=?").get(invoiceId)).toEqual({ created_by: staff.userId });

    const ownList = json(await app.inject({ url: "/api/v1/sales/dashboard", headers: staff.headers }));
    expect(ownList.items[0]).toMatchObject({ id: invoiceId, seller_name: "كاشير اليوم", paid: 5000, remaining: 0 });

    const itemId = (db.prepare("SELECT id FROM sales_items WHERE invoice_id=?").get(invoiceId) as { id: number }).id;
    const returnRes = await app.inject({
      method: "POST",
      url: "/api/v1/sale-returns",
      headers: staff.headers,
      payload: {
        request_id: "return-staff-dashboard",
        sales_invoice_id: invoiceId,
        return_date: DAY,
        reason: "عيب",
        items: [{ sales_item_id: itemId, qty: 1 }],
      },
    });
    expect(returnRes.statusCode).toBe(201);
    const returnId = json(returnRes).id as number;
    expect(db.prepare("SELECT created_by FROM sales_returns WHERE id=?").get(returnId)).toEqual({ created_by: staff.userId });
    const returns = json(await app.inject({ url: "/api/v1/sales/dashboard/returns", headers: staff.headers }));
    expect(returns.items[0]).toMatchObject({ id: returnId, recorded_by: "كاشير اليوم" });
  });
});
