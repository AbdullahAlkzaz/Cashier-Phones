import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import {
  DEFAULT_TEMPLATES,
  PERMISSION_CATALOG,
  PRODUCT_IMPORT_HEADERS,
  type ImportOptions,
} from "@cashier/shared";
import { buildApp } from "../src/app.js";
import type { Db } from "../src/db/index.js";
import { freshDb } from "../src/testUtils.js";
import {
  buildErrorFile,
  buildTemplate,
  cancelImportBatch,
  executeImport,
  importBatchDetail,
  listImportBatches,
  previewImport,
} from "../src/services/productImportService.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeEach(async () => {
  db = freshDb();
  app = await buildApp({ db });
});
afterEach(async () => {
  await app.close();
  db.close();
});

const OPTIONS: ImportOptions = { mode: "create_only", create_categories: false };
const HEADER_LINE = PRODUCT_IMPORT_HEADERS.join(",");

function cell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function csv(rows: string[][]): Buffer {
  return Buffer.from(
    [HEADER_LINE, ...rows.map((row) => row.map(cell).join(","))].join("\r\n"),
    "utf8",
  );
}

const COLUMN = {
  name: 0,
  category: 1,
  barcode: 2,
  sku: 3,
  cost: 4,
  sale: 5,
  min_sale: 6,
  qty: 7,
  min_qty: 8,
  notes: 9,
} as const;

function row(overrides: Partial<Record<keyof typeof COLUMN, string>> = {}): string[] {
  const base = {
    name: "شاحن",
    category: "إكسسوارات",
    barcode: "",
    sku: "",
    cost: "25",
    sale: "60",
    min_sale: "",
    qty: "10",
    min_qty: "2",
    notes: "",
    ...overrides,
  };
  return PRODUCT_IMPORT_HEADERS.map((_, index) =>
    Object.values(base)[index] ?? "",
  );
}

function seedCategory(name = "إكسسوارات"): number {
  const found = db
    .prepare("SELECT id FROM categories WHERE name = ?")
    .get(name) as { id: number } | undefined;
  if (found) return found.id;
  return Number(
    db.prepare("INSERT INTO categories(name, is_active) VALUES (?, 1)").run(name)
      .lastInsertRowid,
  );
}

function counts(table: string): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
}

async function run(buffer: Buffer, options: ImportOptions = OPTIONS) {
  const preview = await previewImport(db, buffer, "products.csv", options);
  const result = executeImport(db, preview.token, preview.file_hash, { userId: 1 });
  return { preview, result };
}

async function unlockOwner(): Promise<Record<string, string>> {
  await app.inject({
    method: "POST",
    url: "/api/v1/setup",
    payload: { password: "supersecret1" },
  });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/owner/unlock",
    payload: { password: "supersecret1" },
  });
  return { "x-owner-token": response.json<{ token: string }>().token };
}

function multipart(
  buffer: Buffer,
  fields: Record<string, string> = {},
  fileName = "products.csv",
): { body: Buffer; contentType: string } {
  const boundary = "cashier-import-boundary";
  const parts: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      ),
    );
  }
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    ),
    buffer,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return {
    body: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

describe("product import template and parsing", () => {
  it("builds an Arabic xlsx template with one ignored example row", async () => {
    const template = await buildTemplate();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(template as unknown as ExcelJS.Buffer);
    expect(workbook.getWorksheet("المنتجات")).toBeTruthy();
    expect(workbook.getWorksheet("تعليمات")).toBeTruthy();
    expect(workbook.getWorksheet("المنتجات")?.getRow(1).values).toEqual(
      expect.arrayContaining([...PRODUCT_IMPORT_HEADERS]),
    );

    const preview = await previewImport(
      db,
      template,
      "قالب.xlsx",
      OPTIONS,
    );
    expect(preview.counts).toEqual({
      new: 0,
      updated: 0,
      skipped: 1,
      errors: 0,
      warnings: 0,
    });
  });

  it("normalizes Arabic-Indic digits and two-decimal EGP into piasters", async () => {
    const preview = await previewImport(
      db,
      csv([
        row({
          name: "شاحن رقمي",
          cost: "٢٥٫٥٠",
          sale: "٦٠",
          min_sale: "٥٥٫٢٥",
          qty: "٣",
          min_qty: "٢",
        }),
      ]),
      "digits.csv",
      { mode: "create_only", create_categories: true },
    );
    expect(preview.counts.errors).toBe(0);
    expect(preview.rows[0]).toMatchObject({
      cost_piasters: 2550,
      sale_piasters: 6000,
      min_sale_piasters: 5525,
      opening_qty: 3,
      min_qty: 2,
      action: "new",
    });
    expect(preview.opening_value_piasters).toBe(3 * 2550);
  });

  it("reports every required validation error and warning with row and field", async () => {
    seedCategory();
    db.prepare(
      "INSERT INTO products(name, sku, barcode, cost_price, sale_price, qty, min_qty) VALUES (?,?,?,?,?,?,?)",
    ).run("موجود", "OLD-1", "EXISTING", 1000, 2000, 0, 0);
    const buffer = csv([
      row({ name: "" }),
      row({ barcode: "DUP", sku: "D1" }),
      row({ name: "مكرر", barcode: "DUP", sku: "D2" }),
      row({ name: "موجود بالباركود", barcode: "EXISTING", sku: "D3" }),
      row({ name: "تصنيف ناقص", category: "مفقود", sku: "D4" }),
      row({ name: "أقل من التكلفة", cost: "20", sale: "10", sku: "D5" }),
      row({ name: "رقم سيئ", cost: "abc", sku: "D6" }),
      row({ name: "حد أعلى من السعر", min_sale: "70", sku: "D7" }),
      row({ name: "كمية صفر", qty: "0", sku: "D8" }),
      row({ name: "تكلفة سالبة", cost: "-1", sku: "D9" }),
      row({ name: "كمية سالبة", qty: "-2", sku: "D10" }),
    ]);
    const preview = await previewImport(db, buffer, "errors.csv", OPTIONS);
    const issue = (field: string, text: string) =>
      expect(
        preview.issues.some(
          (item) => item.field === field && item.message_ar.includes(text),
        ),
      ).toBe(true);

    expect(preview.counts.errors).toBeGreaterThan(0);
    issue("الاسم*", "الاسم مطلوب");
    issue("التكلفة*", "غير صالح أو سالب");
    issue("الكمية الافتتاحية*", "غير صالح أو سالب");
    issue("الحد الأدنى لسعر البيع", "أكبر من سعر البيع");
    issue("الباركود", "مكرر داخل الملف");
    issue("الباركود", "المنتج موجود بالفعل");
    issue("التصنيف*", "التصنيف غير موجود");
    issue("سعر البيع*", "أقل من التكلفة");
    issue("الكمية الافتتاحية*", "صفر");
    issue("الباركود", "فارغ");
    expect(preview.issues.every((item) => item.row >= 2)).toBe(true);
  });

  it("writes the same file with an Arabic reason column for download", async () => {
    const preview = await previewImport(
      db,
      csv([row({ name: "", sku: "ERR-1" }), row({ name: "تحذير", sale: "10", sku: "WARN-1" })]),
      "errors.csv",
      OPTIONS,
    );
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      (await buildErrorFile(preview.token)) as unknown as ExcelJS.Buffer,
    );
    const sheet = workbook.getWorksheet("المنتجات");
    expect(sheet).toBeTruthy();
    expect((sheet?.getRow(1).values as unknown[])).toEqual(
      expect.arrayContaining([...PRODUCT_IMPORT_HEADERS, "السبب"]),
    );
    const reasons = sheet?.getColumn(PRODUCT_IMPORT_HEADERS.length + 1).values ?? [];
    expect(reasons.some((value) => String(value ?? "").includes("خطأ"))).toBe(true);
    expect(reasons.some((value) => String(value ?? "").includes("تحذير"))).toBe(true);
  });

  it("does not write anything during preview", async () => {
    const before = {
      products: counts("products"),
      categories: counts("categories"),
      movements: counts("stock_movements"),
      lots: counts("stock_lots"),
      transactions: counts("transactions"),
      batches: counts("import_batches"),
    };
    await previewImport(db, csv([row()]), "preview.csv", {
      mode: "create_only",
      create_categories: true,
    });
    expect({
      products: counts("products"),
      categories: counts("categories"),
      movements: counts("stock_movements"),
      lots: counts("stock_lots"),
      transactions: counts("transactions"),
      batches: counts("import_batches"),
    }).toEqual(before);
  });
});

describe("product import execution", () => {
  it("refuses execution when the preview has blocking errors", async () => {
    const preview = await previewImport(db, csv([row({ name: "" })]), "bad.csv", {
      mode: "create_only",
      create_categories: true,
    });
    let code = "";
    try {
      executeImport(db, preview.token, preview.file_hash, {});
    } catch (error) {
      code = (error as { code?: string }).code ?? "";
    }
    expect(code).toBe("IMPORT_HAS_ERRORS");
    expect(counts("import_batches")).toBe(0);
    expect(counts("products")).toBe(0);
  });

  it("rolls back every table when execution fails halfway", async () => {
    seedCategory();
    const before = {
      products: counts("products"),
      movements: counts("stock_movements"),
      lots: counts("stock_lots"),
      batches: counts("import_batches"),
      audit: counts("audit_log"),
    };
    const preview = await previewImport(
      db,
      csv([
        row({ name: "جيد", barcode: "GOOD-1", sku: "GOOD-1" }),
        row({ name: "فاشل", barcode: "FAIL-1", sku: "FAIL-1" }),
      ]),
      "atomic.csv",
      OPTIONS,
    );
    db.exec(
      `CREATE TRIGGER fail_import BEFORE INSERT ON products
       WHEN NEW.name = 'فاشل' BEGIN SELECT RAISE(ABORT, 'forced failure'); END;`,
    );
    expect(() =>
      executeImport(db, preview.token, preview.file_hash, { userId: 1 }),
    ).toThrow();
    expect({
      products: counts("products"),
      movements: counts("stock_movements"),
      lots: counts("stock_lots"),
      batches: counts("import_batches"),
      audit: counts("audit_log"),
    }).toEqual(before);
  });

  it("writes stock and FIFO lots only, then sells at the imported cost", async () => {
    seedCategory();
    const { preview, result } = await run(csv([row()]));
    expect(result.batch_id).toBe(1);
    expect(preview.counts.new).toBe(1);
    expect(counts("transactions")).toBe(0);
    expect(counts("stock_movements")).toBe(1);
    const movement = db
      .prepare("SELECT * FROM stock_movements")
      .get() as Record<string, unknown>;
    expect(movement).toMatchObject({
      reason: "import_opening",
      qty_change: 10,
      unit_cost: 2500,
      ref_type: "import_batch",
      ref_id: 1,
    });
    const lot = db.prepare("SELECT * FROM stock_lots").get() as Record<string, unknown>;
    expect(lot).toMatchObject({ qty_in: 10, qty_remaining: 10, unit_cost: 2500 });
    const product = db.prepare("SELECT * FROM products").get() as Record<string, unknown>;
    expect(product.qty).toBe(10);
    expect(product.cost_price).toBe(2500);

    const sold = await app.inject({
      method: "POST",
      url: "/api/v1/sales",
      payload: {
        kind: "products",
        invoice_date: "2026-11-30",
        items: [{ kind: "product", product_id: Number(product.id), qty: 4, unit_price: 6000 }],
      },
    });
    expect(sold.statusCode).toBe(201);
    const sale = sold.json<{ id: number; profit: number }>();
    expect(sale.profit).toBe(4 * (6000 - 2500));
    const item = db
      .prepare("SELECT cost_total FROM sales_items")
      .get() as { cost_total: number };
    expect(item.cost_total).toBe(4 * 2500);
    expect(
      (db.prepare("SELECT qty_remaining FROM stock_lots").get() as { qty_remaining: number })
        .qty_remaining,
    ).toBe(6);
    expect(counts("transactions")).toBe(1); // only the sale, never the opening stock
  });

  it("updates prices but never changes an existing product's quantity", async () => {
    const categoryId = seedCategory();
    const productId = Number(
      db
        .prepare(
          `INSERT INTO products(name, sku, barcode, type, category_id, cost_price, sale_price, qty, min_qty)
           VALUES (?,?,?,'accessory',?,?,?,?,?)`,
        )
        .run("قديم", "OLD-1", "BAR-1", categoryId, 1000, 2000, 5, 1).lastInsertRowid,
    );
    db.prepare(
      `INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost)
       VALUES (?, 5, 'purchase', 1000)`,
    ).run(productId);
    db.prepare(
      `INSERT INTO stock_lots(product_id, purchase_item_id, received_at, qty_in, qty_remaining, unit_cost)
       VALUES (?, NULL, '2026-11-01', 5, 5, 1000)`,
    ).run(productId);

    const preview = await previewImport(
      db,
      csv([row({ barcode: "BAR-1", sku: "OLD-1", cost: "30", sale: "70", qty: "99" })]),
      "update.csv",
      { mode: "create_update", create_categories: false },
    );
    expect(preview.rows[0]?.action).toBe("update");
    expect(
      preview.issues.some((issue) => issue.message_ar.includes("لن تتغير")),
    ).toBe(true);
    executeImport(db, preview.token, preview.file_hash, {});

    const product = db
      .prepare("SELECT * FROM products WHERE id = ?")
      .get(productId) as Record<string, unknown>;
    expect(product).toMatchObject({ cost_price: 3000, sale_price: 7000, qty: 5 });
    const lot = db
      .prepare("SELECT qty_in, qty_remaining FROM stock_lots WHERE product_id = ?")
      .get(productId) as { qty_in: number; qty_remaining: number };
    expect(lot).toEqual({ qty_in: 5, qty_remaining: 5 });
  });

  it("warns when the same file hash is imported twice", async () => {
    seedCategory();
    const buffer = csv([row({ name: "منتج وحيد" })]);
    await run(buffer);
    const preview = await previewImport(db, buffer, "products.csv", OPTIONS);
    expect(preview.duplicate_file).toBe(true);
  });
});

describe("import batch cancellation", () => {
  it("reverses stock and deactivates new products before any later movement", async () => {
    seedCategory();
    const { result } = await run(csv([row()]));
    const product = db.prepare("SELECT id FROM products").get() as { id: number };
    const detail = importBatchDetail(db, result.batch_id);
    expect(detail.blockers).toEqual([]);

    cancelImportBatch(db, result.batch_id, { userId: 1 });
    const after = db
      .prepare("SELECT is_active, qty FROM products WHERE id = ?")
      .get(product.id) as { is_active: number; qty: number };
    expect(after).toEqual({ is_active: 0, qty: 0 });
    const reasons = (
      db.prepare("SELECT reason, qty_change FROM stock_movements ORDER BY id").all() as Array<{
        reason: string;
        qty_change: number;
      }>
    );
    expect(reasons).toEqual([
      { reason: "import_opening", qty_change: 10 },
      { reason: "import_reversal", qty_change: -10 },
    ]);
    expect(
      (db.prepare("SELECT qty_remaining FROM stock_lots").get() as { qty_remaining: number })
        .qty_remaining,
    ).toBe(0);
    expect(counts("transactions")).toBe(0);
    expect(listImportBatches(db)[0]?.status).toBe("cancelled");
  });

  it("refuses cancellation after a sale and returns the blocking product", async () => {
    seedCategory();
    const { result } = await run(csv([row({ name: "منتج مباع" })]));
    const product = db.prepare("SELECT id FROM products").get() as { id: number };
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/sales",
          payload: {
            kind: "products",
            invoice_date: "2026-11-30",
            items: [
              { kind: "product", product_id: product.id, qty: 1, unit_price: 6000 },
            ],
          },
        })
      ).statusCode,
    ).toBe(201);

    const detail = importBatchDetail(db, result.batch_id);
    expect(detail.blockers).toHaveLength(1);
    expect(detail.blockers[0]).toContain("منتج مباع");
    let code = "";
    try {
      cancelImportBatch(db, result.batch_id, {});
    } catch (error) {
      code = (error as { code?: string }).code ?? "";
    }
    expect(code).toBe("IMPORT_CANCEL_BLOCKED");
    expect(listImportBatches(db)[0]?.status).toBe("completed");
  });
});

describe("import routes", () => {
  it("serves the template and accepts a multipart preview only for the owner", async () => {
    const denied = await app.inject({
      method: "GET",
      url: "/api/v1/inventory/import/template",
    });
    expect(denied.statusCode).toBe(403);
    const headers = await unlockOwner();
    const template = await app.inject({
      method: "GET",
      url: "/api/v1/inventory/import/template",
      headers,
    });
    expect(template.statusCode).toBe(200);
    expect(template.headers["content-type"]).toContain("spreadsheetml");

    const upload = multipart(csv([row()]), {
      mode: "create_only",
      create_categories: "true",
    });
    const preview = await app.inject({
      method: "POST",
      url: "/api/v1/inventory/import/preview",
      headers: { ...headers, "content-type": upload.contentType },
      payload: upload.body,
    });
    expect(preview.statusCode).toBe(200);
    const body = preview.json<{ token: string; counts: { new: number } }>();
    expect(body.counts.new).toBe(1);
    expect(body.token).toHaveLength(48);

    const noToken = await app.inject({
      method: "POST",
      url: "/api/v1/inventory/import/preview",
      headers: { "content-type": upload.contentType },
      payload: upload.body,
    });
    expect(noToken.statusCode).toBe(403);
  });

  it("registers the permission but keeps the routes owner-only for staff", async () => {
    const permission = "action.inventory.import";
    expect(PERMISSION_CATALOG).toContain(permission);
    expect(
      Object.values(DEFAULT_TEMPLATES).every((names) => !names.includes(permission)),
    ).toBe(true);

    const setup = await app.inject({
      method: "POST",
      url: "/api/v1/setup",
      payload: { password: "supersecret1" },
    });
    const { lan_access_key: lanKey } = setup.json<{ lan_access_key: string }>();
    const unlocked = await app.inject({
      method: "POST",
      url: "/api/v1/owner/unlock",
      payload: { password: "supersecret1" },
    });
    const { token: ownerToken } = unlocked.json<{ token: string }>();
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/users",
      headers: { "x-owner-token": ownerToken },
      payload: { name: "أحمد", role: "cashier", pin: "1234" },
    });
    const { id: userId } = created.json<{ id: number }>();

    const codeResponse = await app.inject({
      method: "POST",
      url: "/api/v1/pairing-codes",
      headers: { "x-owner-token": ownerToken },
      payload: { kind: "cashier_pc" },
    });
    const { code } = codeResponse.json<{ code: string }>();
    const paired = await app.inject({
      method: "POST",
      url: "/api/v1/devices/pair",
      payload: { code, name: "الكاشير", lan_key: lanKey },
    });
    const { token: deviceToken } = paired.json<{ token: string }>();
    const loggedIn = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-device-token": deviceToken },
      payload: { secret: "1234" },
    });
    const { session_token: sessionToken } = loggedIn.json<{ session_token: string }>();

    const grant = await app.inject({
      method: "PUT",
      url: `/api/v1/users/${userId}/permissions`,
      headers: { "x-owner-token": ownerToken },
      payload: { permissions: [permission] },
    });
    expect(grant.statusCode).toBe(200);
    const denied = await app.inject({
      method: "GET",
      url: "/api/v1/inventory/import/template",
      headers: { "x-device-token": deviceToken, "x-session-token": sessionToken },
    });
    expect(denied.statusCode).toBe(403);
    expect(
      (db.prepare("SELECT value FROM settings WHERE key = 'auth_enforced'").get() as {
        value: string;
      }).value,
    ).toBe("0");
  });
});

describe("import performance on a temporary database", () => {
  it("previews and executes 10,000 rows in under 10 seconds", async () => {
    seedCategory();
    const lines = Array.from({ length: 10_000 }, (_, index) =>
      row({
        name: `منتج ${index + 1}`,
        barcode: `BC-${index + 1}`,
        sku: `SKU-${index + 1}`,
      }),
    );
    const buffer = csv(lines);
    const started = performance.now();
    const { result } = await run(buffer);
    const elapsed = performance.now() - started;
    console.log(`import 10,000 rows: ${elapsed.toFixed(0)} ms`);
    expect(result.counts.new).toBe(10_000);
    expect(elapsed).toBeLessThan(10_000);
  }, 60_000);

  it("measures 100,000 rows once on the same temporary setup", async () => {
    seedCategory();
    const lines = Array.from({ length: 100_000 }, (_, index) =>
      row({
        name: `منتج ${index + 1}`,
        barcode: `BIG-${index + 1}`,
        sku: `BIGSKU-${index + 1}`,
      }),
    );
    const buffer = csv(lines);
    const started = performance.now();
    const { result } = await run(buffer);
    const elapsed = performance.now() - started;
    console.log(`import 100,000 rows: ${elapsed.toFixed(0)} ms`);
    expect(result.counts.new).toBe(100_000);
  }, 240_000);
});
