import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import * as authService from "../src/services/authService.js";
import { DevicesService } from "../src/services/devicesService.js";
import { getInventorySummary, getProducts } from "../src/services/inventoryService.js";
import { UserSessions } from "../src/services/userSessionsService.js";
import { UsersService } from "../src/services/usersService.js";
import { routeRegistry } from "../src/auth/routePermissions.js";
import { replaceUserPermissions } from "../src/repositories/authRepository.js";
import { freshDb } from "../src/testUtils.js";

const PASSWORD = "superpass1";
const PIN = "1234";
const CURRENT_CAIRO_MONTH = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Cairo",
  year: "numeric",
  month: "2-digit",
}).format(new Date());

type Db = ReturnType<typeof freshDb>;

function seed(db: Db) {
  const categoryId = Number(
    db
      .prepare("INSERT INTO categories(name, is_active) VALUES (?, 1)")
      .run("إكسسوارات").lastInsertRowid,
  );
  const product = (name: string, cost: number, sale: number, min: number, active = 1) =>
    Number(
      db
        .prepare(
          `INSERT INTO products(name, type, category_id, cost_price, sale_price, min_qty, is_active)
           VALUES (?, 'accessory', ?, ?, ?, ?, ?)`,
        )
        .run(name, categoryId, cost, sale, min, active).lastInsertRowid,
    );
  const good = product("شاحن", 1000, 1500, 2);
  const low = product("بطارية", 700, 600, 2);
  const out = product("كابل", 500, 700, 1);
  const inactive = product("قديم", 900, 1200, 1, 0);
  for (const [id, qty, cost] of [
    [good, 5, 1000],
    [low, 1, 700],
    [out, 0, 500],
    [inactive, 10, 900],
  ] as const) {
    if (qty > 0)
      db.prepare(
        "INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, ?, 'purchase', ?)",
      ).run(id, qty, cost);
  }
  const phone = (imei: string, cost: number, status: string) =>
    Number(
      db
        .prepare(
          `INSERT INTO phones(brand, model, imei, condition, cost_price, sale_price, status)
           VALUES ('ايفون', '15', ?, 'new', ?, ?, ?)`,
        )
        .run(imei, cost, cost + 4000, status).lastInsertRowid,
    );
  const available1 = phone("490154203237501", 10000, "in_stock");
  const available2 = phone("490154203237502", 15000, "in_stock");
  const sold = phone("490154203237503", 20000, "sold");
  const invoiceId = Number(
    db
      .prepare(
        `INSERT INTO sales_invoices(number, kind, invoice_date, subtotal, tax_rate_bp, tax, total, status)
         VALUES (1, 'phones', '2026-11-15', 24000, 0, 0, 24000, 'posted')`,
      )
      .run().lastInsertRowid,
  );
  db.prepare(
    `INSERT INTO sales_items(invoice_id, phone_id, qty, unit_price, unit_cost, line_total)
     VALUES (?, ?, 1, 24000, 20000, 24000)`,
  ).run(invoiceId, sold);
  // The summary always uses the real current month; keep one sale in it without changing the fixed-date test above.
  const currentInvoiceId = Number(
    db
      .prepare(
        `INSERT INTO sales_invoices(number, kind, invoice_date, subtotal, tax_rate_bp, tax, total, status)
         VALUES (2, 'phones', ?, 24000, 0, 0, 24000, 'posted')`,
      )
      .run(`${CURRENT_CAIRO_MONTH}-16`).lastInsertRowid,
  );
  db.prepare(
    `INSERT INTO sales_items(invoice_id, phone_id, qty, unit_price, unit_cost, line_total)
     VALUES (?, ?, 1, 24000, 20000, 24000)`,
  ).run(currentInvoiceId, sold);
  return { categoryId, good, low, out, available1, available2, sold };
}

function deepKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(deepKeys);
  if (value && typeof value === "object")
    return Object.entries(value).flatMap(([key, nested]) => [key, ...deepKeys(nested)]);
  return [];
}

const SENSITIVE =
  /(^|_)(cost|costs|profit|profits|margin|margins)(_|$)|\b(stock_value|stock_values|inventory_value|purchase_price|cost_of_goods|cost_of_sales)\b/;
const normalize = (key: string) =>
  key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

async function staffHeaders(
  app: Awaited<ReturnType<typeof buildApp>>,
  db: Db,
  permissions: string[],
  name: string,
  pin: string,
  lanKey: string,
) {
  const users = new UsersService(db);
  const devices = new DevicesService(db);
  const sessions = new UserSessions(db);
  const user = await users.create({ name, role: "cashier", pin }, {});
  replaceUserPermissions(db, user.id, permissions);
  const code = devices.createPairingCode("repair_pc", {});
  const paired = devices.pair(
    { code: code.code, name: "الصيانة", lanKey },
    true,
    {},
  );
  const session = sessions.create(user.id, paired.device_id);
  return {
    "x-device-token": paired.token,
    "x-session-token": session.token,
  };
}

describe("ملخص المخزون المحسوب", () => {
  it("يحسب البطاقات وشريحة المخزون وهامش الربح من الحركة لا من products.qty", () => {
    const db = freshDb();
    seed(db);
    const summary = getInventorySummary(db, new Date("2026-11-20T10:00:00Z"));
    expect(summary).toEqual({
      active_products: 3,
      low_stock_products: 1,
      out_of_stock_products: 1,
      stock_value: 5700,
      phones_total: 3,
      phones_available: 2,
      phones_available_cost: 25000,
      phones_sold_this_month: 1,
      month: "2026-11",
    });

    const low = getProducts(db, { search: "", stock: "low", page: 1, page_size: 20 });
    expect(low.items).toHaveLength(1);
    expect(low.items[0]).toMatchObject({
      name: "بطارية",
      current_qty: 1,
      stock_status: "low",
      margin_percent: -14,
    });
    const out = getProducts(db, { search: "", stock: "out", page: 1, page_size: 20 });
    expect(out.items).toHaveLength(1);
    expect(out.items[0]).toMatchObject({ name: "كابل", stock_status: "out" });
    const all = getProducts(db, { search: "", page: 1, page_size: 20 });
    const charger = all.items.find(
      (item) => (item as { name?: string }).name === "شاحن",
    ) as { margin_percent?: number | null } | undefined;
    expect(charger?.margin_percent).toBe(50);
    db.close();
  });

  it("يسجل مسار الملخص في سجل المسارات ويمنع تسريب التكلفة مع auth_enforced=1", async () => {
    const db = freshDb();
    const sessions = new OwnerSessions();
    const app = await buildApp({ db, sessions });
    const { lanKey } = await authService.setupOwner(db, PASSWORD);
    const permissions = await staffHeaders(
      app,
      db,
      ["page.inventory", "tab.inventory.products", "tab.inventory.phones"],
      "كاشير بلا تكلفة",
      PIN,
      lanKey,
    );
    seed(db);
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();

    const registry = routeRegistry(app);
    const route = registry.find(
      (entry) => entry.method === "GET" && entry.url === "/api/v1/inventory/summary",
    );
    expect(route?.permission).toBe("page.inventory");

    const summaryResponse = await app.inject({
      url: "/api/v1/inventory/summary",
      headers: permissions,
    });
    expect(summaryResponse.statusCode).toBe(200);
    const summary = summaryResponse.json() as Record<string, unknown>;
    expect(summary).toMatchObject({
      active_products: 3,
      low_stock_products: 1,
      out_of_stock_products: 1,
      phones_total: 3,
      phones_available: 2,
      phones_sold_this_month: 1,
      month: CURRENT_CAIRO_MONTH,
    });
    expect(deepKeys(summary).filter((key) => SENSITIVE.test(normalize(key)))).toEqual([]);

    const productsResponse = await app.inject({
      url: "/api/v1/products?page=1&page_size=20&stock=low",
      headers: permissions,
    });
    expect(productsResponse.statusCode).toBe(200);
    const products = productsResponse.json() as Record<string, unknown>;
    const leaked = deepKeys(products).filter((key) => SENSITIVE.test(normalize(key)));
    expect(leaked, JSON.stringify(leaked)).toEqual([]);

    await app.close();
    db.close();
  });

  it("يسمح بمفاتيح التكلفة لمن يملك view.cost", async () => {
    const db = freshDb();
    const sessions = new OwnerSessions();
    const app = await buildApp({ db, sessions });
    const { lanKey } = await authService.setupOwner(db, PASSWORD);
    const permissions = await staffHeaders(
      app,
      db,
      ["page.inventory", "tab.inventory.products", "view.cost"],
      "كاشير بالتكلفة",
      "2345",
      lanKey,
    );
    seed(db);
    db.prepare("UPDATE settings SET value='1' WHERE key='auth_enforced'").run();

    const response = await app.inject({
      url: "/api/v1/inventory/summary",
      headers: permissions,
    });
    expect(response.statusCode).toBe(200);
    const keys = deepKeys(response.json());
    expect(keys).toContain("stock_value");
    expect(keys).toContain("phones_available_cost");

    const products = await app.inject({
      url: "/api/v1/products?page=1&page_size=20",
      headers: permissions,
    });
    const productKeys = deepKeys(products.json());
    expect(productKeys).toContain("cost_price");
    expect(productKeys).toContain("margin_percent");

    await app.close();
    db.close();
  });
});
