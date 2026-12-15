import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
let imageDir: string;
const json = (response: { body: string }) =>
  JSON.parse(response.body) as Record<string, any>;

beforeEach(async () => {
  db = openDb(":memory:");
  migrate(db);
  imageDir = await fs.mkdtemp(path.join(os.tmpdir(), "cashier-images-"));
  app = await buildApp({
    db,
    imageDir,
    sessions: new OwnerSessions(() => 1_000_000),
  });
});

afterEach(async () => {
  await app.close();
  db.close();
  await fs.rm(imageDir, { recursive: true, force: true });
});

async function ownerHeaders(): Promise<Record<string, string>> {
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
  return { "x-owner-token": json(response).token as string };
}

const product = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  type: "accessory",
  sku: `${name}-sku`,
  barcode: `${name}-barcode`,
  cost_price: 0,
  sale_price: 0,
  min_qty: 0,
  ...extra,
});

function multipartImage(buffer: Buffer): { body: Buffer; contentType: string } {
  const boundary = "cashier-test-boundary";
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="product.png"\r\nContent-Type: image/png\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    body: Buffer.concat([head, buffer, tail]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

describe("products and categories", () => {
  it("creates, lists, paginates, and prevents deleting a linked category", async () => {
    const headers = await ownerHeaders();
    const category = await app.inject({
      method: "POST",
      url: "/api/v1/categories",
      headers,
      payload: { name: "شواحن" },
    });
    expect(category.statusCode).toBe(201);
    const categoryId = json(category).id as number;
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/products",
      headers,
      payload: product("شاحن", { category_id: categoryId }),
    });
    expect(created.statusCode).toBe(201);
    const list = await app.inject({
      url: "/api/v1/products?page=1&page_size=1&search=شاحن",
    });
    expect(list.statusCode).toBe(200);
    expect(json(list).items).toHaveLength(1);
    expect(json(list).total).toBe(1);
    const blocked = await app.inject({
      method: "DELETE",
      url: `/api/v1/categories/${categoryId}`,
      headers,
    });
    expect(blocked.statusCode).toBe(409);
    const categories = await app.inject({
      url: "/api/v1/categories?search=شاحن",
    });
    expect(json(categories)).toHaveLength(0);
    const categoryList = await app.inject({
      url: "/api/v1/categories?search=شواحن",
    });
    expect(json(categoryList)[0].product_count).toBe(1);
  });

  it("generates a stable SKU when the caller leaves it empty", async () => {
    const headers = await ownerHeaders();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/products",
      headers,
      payload: product("جراب", { sku: undefined, barcode: undefined }),
    });
    expect(response.statusCode).toBe(201);
    expect(json(response).sku).toMatch(/^PRD-\d{6}$/);
  });

  it("records a single-product opening quantity as stock truth and a FIFO lot", async () => {
    const headers = await ownerHeaders();
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/products",
      headers,
      payload: product("بطارية افتتاحية", {
        cost_price: 1500,
        sale_price: 3000,
        opening_qty: 7,
      }),
    });
    expect(created.statusCode).toBe(201);
    const id = json(created).id as number;
    const movement = db
      .prepare("SELECT * FROM stock_movements WHERE product_id = ?")
      .get(id) as Record<string, any>;
    expect(movement).toMatchObject({
      qty_change: 7,
      reason: "opening_balance",
      unit_cost: null,
      ref_type: "product",
      ref_id: id,
    });
    const lot = db
      .prepare("SELECT * FROM stock_lots WHERE product_id = ?")
      .get(id) as Record<string, any>;
    expect(lot).toMatchObject({ qty_in: 7, qty_remaining: 7, unit_cost: 1500 });
    expect(json(created).current_qty ?? 7).toBe(7);
    expect(
      (db.prepare("SELECT COUNT(*) AS n FROM transactions").get() as { n: number }).n,
    ).toBe(0);
  });

  it("uses stock movements as the displayed product balance", async () => {
    const headers = await ownerHeaders();
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/products",
      headers,
      payload: product("بطارية"),
    });
    const id = json(created).id as number;
    db.prepare(
      "INSERT INTO stock_movements(product_id, qty_change, reason) VALUES (?, ?, ?)",
    ).run(id, 5, "purchase");
    const response = await app.inject({
      url: "/api/v1/products?page=1&page_size=20&search=بطارية",
    });
    expect(json(response).items[0].current_qty).toBe(5);
    const movements = await app.inject({
      url: `/api/v1/inventory/movements?product_id=${id}`,
    });
    expect(json(movements).items[0]).toMatchObject({
      product_id: id,
      qty_change: 5,
      reason: "purchase",
    });
  });

  it("rolls back a duplicate product code and keeps the first product", async () => {
    const headers = await ownerHeaders();
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/products",
          headers,
          payload: product("كابل"),
        })
      ).statusCode,
    ).toBe(201);
    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/products",
      headers,
      payload: product("كابل آخر", {
        sku: "كابل-sku",
        barcode: "كابل-barcode",
      }),
    });
    expect(duplicate.statusCode).toBe(409);
    const all = await app.inject({
      url: "/api/v1/products?page=1&page_size=20&search=",
    });
    expect(json(all).total).toBe(1);
  });

  it("uploads, replaces, serves, and deletes product images", async () => {
    const headers = await ownerHeaders();
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/products",
      headers,
      payload: product("صورة"),
    });
    const id = json(created).id as number;
    const editedWithoutImage = await app.inject({
      method: "PATCH",
      url: `/api/v1/products/${id}`,
      headers,
      payload: { name: "صورة معدلة", cost_price: 0, sale_price: 0, min_qty: 0 },
    });
    expect(editedWithoutImage.statusCode).toBe(200);
    expect(json(editedWithoutImage).image_path).toBeNull();
    const first = await sharp({
      create: { width: 320, height: 180, channels: 3, background: "red" },
    })
      .png()
      .toBuffer();
    const firstPart = multipartImage(first);
    const uploaded = await app.inject({
      method: "POST",
      url: `/api/v1/products/${id}/image`,
      headers: { ...headers, "content-type": firstPart.contentType },
      payload: firstPart.body,
    });
    expect(uploaded.statusCode).toBe(200);
    const paths = json(uploaded);
    expect(paths.image_path).toMatch(/^products\/.+\.webp$/);
    expect(paths.thumb_path).toMatch(/^products\/.+-thumb\.webp$/);
    const thumb = await app.inject({
      method: "GET",
      url: `/api/v1/products/${id}/image?variant=thumb`,
    });
    expect(thumb.statusCode).toBe(200);
    expect(thumb.headers["content-type"]).toContain("image/webp");
    const thumbMeta = await sharp(thumb.rawPayload).metadata();
    expect(thumbMeta.width).toBeLessThanOrEqual(200);
    const second = await sharp({
      create: { width: 100, height: 100, channels: 3, background: "blue" },
    })
      .png()
      .toBuffer();
    const secondPart = multipartImage(second);
    const replaced = await app.inject({
      method: "POST",
      url: `/api/v1/products/${id}/image`,
      headers: { ...headers, "content-type": secondPart.contentType },
      payload: secondPart.body,
    });
    expect(replaced.statusCode).toBe(200);
    expect(replaced.json().image_path).not.toBe(paths.image_path);
    const editedWithImage = await app.inject({
      method: "PATCH",
      url: `/api/v1/products/${id}`,
      headers,
      payload: {
        name: "صورة بعد الاستبدال",
        cost_price: 0,
        sale_price: 0,
        min_qty: 0,
      },
    });
    expect(editedWithImage.statusCode).toBe(200);
    expect(editedWithImage.json().image_path).toBe(replaced.json().image_path);
    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/products/${id}/image`,
      headers,
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json().image_path).toBeNull();
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/v1/products/${id}/image?variant=thumb`,
        })
      ).statusCode,
    ).toBe(404);
  });
});

describe("phones and IMEI", () => {
  const phone = {
    brand: "Apple",
    model: "iPhone",
    storage: "128GB",
    color: "أسود",
    imei: "490154203237518",
    condition: "new",
    cost_price: 0,
    sale_price: 0,
  };

  it("rejects invalid IMEI and accepts a valid unique IMEI", async () => {
    const headers = await ownerHeaders();
    const invalid = await app.inject({
      method: "POST",
      url: "/api/v1/phones",
      headers,
      payload: { ...phone, imei: "123456789012345" },
    });
    expect(invalid.statusCode).toBe(400);
    const valid = await app.inject({
      method: "POST",
      url: "/api/v1/phones",
      headers,
      payload: phone,
    });
    expect(valid.statusCode).toBe(201);
    expect(json(valid).imei).toBe(phone.imei);
  });

  it("enforces unique IMEI under concurrent requests", async () => {
    const headers = await ownerHeaders();
    const responses = await Promise.all([
      app.inject({
        method: "POST",
        url: "/api/v1/phones",
        headers,
        payload: phone,
      }),
      app.inject({
        method: "POST",
        url: "/api/v1/phones",
        headers,
        payload: phone,
      }),
    ]);
    expect(responses.map((response) => response.statusCode).sort()).toEqual([
      201, 409,
    ]);
    const count = (
      db
        .prepare("SELECT COUNT(*) AS count FROM phones WHERE imei = ?")
        .get(phone.imei) as { count: number }
    ).count;
    expect(count).toBe(1);
  });
});

describe("phones & ledger", () => {
  const makeImei = (n: number): string => {
    const base = String(n).padStart(14, "0");
    let sum = 0;
    for (let k = 13; k >= 0; k--) {
      const d = Number(base[k]!);
      sum += k % 2 === 1 ? (d * 2 > 9 ? d * 2 - 9 : d * 2) : d;
    }
    return base + String((10 - (sum % 10)) % 10);
  };
  const imeiNew1 = makeImei(1),
    imeiNew2 = makeImei(2),
    imeiUsed = makeImei(3);
  async function postProductModel(
    headers: Record<string, string>,
    name: string,
  ): Promise<Record<string, any>> {
    return json(
      await app.inject({
        method: "POST",
        url: "/api/v1/products",
        headers,
        payload: product(name),
      }),
    );
  }

  it("creates a batch of new phones from a product model, rejects invalid/duplicate IMEI", async () => {
    const headers = await ownerHeaders();
    const model = await postProductModel(headers, "موديل جديد");
    const invalid = await app.inject({
      method: "POST",
      url: "/api/v1/phones/new",
      headers,
      payload: {
        model_id: model.id,
        items: [{ imei: "123456789012345", cost_price: 100 }],
      },
    });
    expect(invalid.statusCode).toBe(400);
    const dupInBatch = await app.inject({
      method: "POST",
      url: "/api/v1/phones/new",
      headers,
      payload: {
        model_id: model.id,
        items: [
          { imei: imeiNew1, cost_price: 100 },
          { imei: imeiNew1, cost_price: 200 },
        ],
      },
    });
    expect(dupInBatch.statusCode).toBe(409);
    const ok = await app.inject({
      method: "POST",
      url: "/api/v1/phones/new",
      headers,
      payload: {
        model_id: model.id,
        items: [
          {
            imei: imeiNew1,
            serial: "S-A",
            storage: "128GB",
            color: "أسود",
            cost_price: 2500,
          },
          { imei: imeiNew2, cost_price: 2500 },
        ],
      },
    });
    expect(ok.statusCode).toBe(201);
    const phones = json(ok);
    expect(phones).toHaveLength(2);
    expect(phones.map((p: { imei: string }) => p.imei)).toEqual(
      expect.arrayContaining([imeiNew1, imeiNew2]),
    );
    expect(
      phones.every(
        (p: { condition: string; cost_price: number }) =>
          p.condition === "new" && p.cost_price === 2500,
      ),
    ).toBe(true);
    expect(
      phones.find((p: { imei: string }) => p.imei === imeiNew1),
    ).toMatchObject({ serial: "S-A", condition_notes: null });
    expect(new Set(phones.map((p: { imei: string }) => p.imei)).size).toBe(2);
    expect(
      (
        db.prepare("SELECT COUNT(*) AS count FROM stock_movements").get() as {
          count: number;
        }
      ).count,
    ).toBe(0);
    const taken = await app.inject({
      method: "POST",
      url: "/api/v1/phones/new",
      headers,
      payload: {
        model_id: model.id,
        items: [{ imei: imeiNew1, cost_price: 1 }],
      },
    });
    expect(taken.statusCode).toBe(409);
    const missing = await app.inject({
      method: "POST",
      url: "/api/v1/phones/new",
      headers,
      payload: {
        model_id: 9999,
        items: [{ imei: makeImei(9), cost_price: 1 }],
      },
    });
    expect(missing.statusCode).toBe(404);
  });

  it("creates a used phone, stores actual cost and supports multiple photos", async () => {
    const headers = await ownerHeaders();
    const model = await postProductModel(headers, "موديل مستعمل");
    const used = await app.inject({
      method: "POST",
      url: "/api/v1/phones/used",
      headers,
      payload: {
        model_id: model.id,
        imei: imeiUsed,
        serial: "S-U",
        cost_price: 1500,
        condition_notes: "خدوش بسيطة",
      },
    });
    expect(used.statusCode).toBe(201);
    const phone = json(used);
    expect(phone).toMatchObject({
      condition: "used",
      cost_price: 1500,
      imei: imeiUsed,
    });
    expect(phone.condition_notes).toBe("خدوش بسيطة");
    const dup = await app.inject({
      method: "POST",
      url: "/api/v1/phones/used",
      headers,
      payload: { model_id: model.id, imei: imeiUsed, cost_price: 100 },
    });
    expect(dup.statusCode).toBe(409);
    expect(
      (
        db.prepare("SELECT COUNT(*) AS count FROM phones").get() as {
          count: number;
        }
      ).count,
    ).toBeGreaterThanOrEqual(1);
    expect(
      (
        db.prepare("SELECT COUNT(*) AS count FROM stock_movements").get() as {
          count: number;
        }
      ).count,
    ).toBe(0);
    const images = json(
      await app.inject({
        method: "GET",
        url: `/api/v1/phones/${phone.id}/images`,
      }),
    );
    expect(images).toHaveLength(0);
  });

  it("stores brand and model separately when brand is provided (new/used) and keeps legacy behavior when omitted", async () => {
    const headers = await ownerHeaders();
    const model = await postProductModel(headers, "موديل فصل الماركة");

    const createdNew = json(
      await app.inject({
        method: "POST",
        url: "/api/v1/phones/new",
        headers,
        payload: {
          brand: "Xiaomi",
          model_name: "15 Ultra",
          items: [{ imei: makeImei(20), cost_price: 1000 }],
        },
      }),
    );
    expect(createdNew[0]).toMatchObject({ brand: "Xiaomi", model: "15 Ultra" });

    const createdUsed = json(
      await app.inject({
        method: "POST",
        url: "/api/v1/phones/used",
        headers,
        payload: {
          brand: "Samsung",
          model_name: "A52",
          imei: makeImei(21),
          cost_price: 800,
          condition_notes: "مستعمل",
        },
      }),
    );
    expect(createdUsed).toMatchObject({ brand: "Samsung", model: "A52" });

    // legacy clients (no brand) keep the old behavior: brand=model=model_name
    const legacyNew = json(
      await app.inject({
        method: "POST",
        url: "/api/v1/phones/new",
        headers,
        payload: {
          model_name: "Xiaomi 15 Ultra",
          items: [{ imei: makeImei(22), cost_price: 1000 }],
        },
      }),
    );
    expect(legacyNew[0]).toMatchObject({
      brand: "Xiaomi 15 Ultra",
      model: "Xiaomi 15 Ultra",
    });

    const legacyUsed = json(
      await app.inject({
        method: "POST",
        url: "/api/v1/phones/used",
        headers,
        payload: {
          model_name: "Old Model",
          imei: makeImei(23),
          cost_price: 500,
          condition_notes: "قديم",
        },
      }),
    );
    expect(legacyUsed).toMatchObject({ brand: "Old Model", model: "Old Model" });

    // blank brand behaves like omitted (schema trims to undefined)
    const blankBrand = json(
      await app.inject({
        method: "POST",
        url: "/api/v1/phones/new",
        headers,
        payload: {
          brand: "   ",
          model_name: "Nokia 3310",
          items: [{ imei: makeImei(24), cost_price: 100 }],
        },
      }),
    );
    expect(blankBrand[0]).toMatchObject({ brand: "Nokia 3310", model: "Nokia 3310" });
  });

  it("shows product movements and phone sales merged in the ledger without duplication", async () => {
    const headers = await ownerHeaders();
    const model = await postProductModel(headers, "موديل جرد");
    const phone = json(
      await app.inject({
        method: "POST",
        url: "/api/v1/phones/used",
        headers,
        payload: { model_id: model.id, imei: imeiUsed, cost_price: 2000 },
      }),
    );
    db.prepare(
      "INSERT INTO stock_movements(product_id, qty_change, reason, ref_type, ref_id, unit_cost) VALUES (?, ?, 'purchase', 'purchase_invoice', ?, ?)",
    ).run(model.id, 2, 7, 2000);
    const saleInsert = db.prepare(
      "INSERT INTO sales_invoices(number, kind, invoice_date, subtotal, tax_rate_bp, tax, total, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'posted')",
    );
    const saleResult = saleInsert.run(
      1,
      "phones",
      "2026-11-19",
      2400,
      0,
      0,
      2400,
    );
    const saleId = Number(saleResult.lastInsertRowid);
    db.prepare(
      "INSERT INTO sales_items(invoice_id, phone_id, qty, unit_price, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(saleId, phone.id, 1, 2400, 2000, 2400);
    const ledger = json(
      await app.inject({ url: "/api/v1/inventory/ledger?page=1&page_size=10" }),
    );
    const phoneRows = ledger.items.filter(
      (row: Record<string, unknown>) => row.source === "phone",
    );
    const productRows = ledger.items.filter(
      (row: Record<string, unknown>) =>
        row.source === "product" && row.product_id === model.id,
    );
    expect(phoneRows).toHaveLength(1);
    expect(phoneRows[0]).toMatchObject({
      reason: "sale",
      imei: imeiUsed,
      qty: 1,
      invoice_number: 1,
      ref_id: saleId,
      unit_price: 2400,
    });
    expect(productRows).toHaveLength(1);
    const byImei = json(
      await app.inject({
        url: `/api/v1/inventory/ledger?q=${imeiUsed}&page=1&page_size=10`,
      }),
    );
    expect(
      byImei.items.filter(
        (row: Record<string, unknown>) => row.source === "phone",
      ),
    ).toHaveLength(1);
    expect(
      byImei.items.filter(
        (row: Record<string, unknown>) =>
          row.source === "product" && row.product_id === model.id,
      ),
    ).toHaveLength(0);
    const moves = json(
      await app.inject({
        url: `/api/v1/inventory/movements?product_id=${model.id}`,
      }),
    );
    expect(moves.items).toHaveLength(1);
    expect(moves.items[0]).toMatchObject({ qty_change: 2 });
  });
});

describe("owner-only activation", () => {
  async function createProduct(headers: Record<string, string>, name: string) {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/products",
      headers,
      payload: product(name),
    });
    expect(created.statusCode).toBe(201);
    return json(created).id as number;
  }
  const isActive = (id: number) =>
    (
      db.prepare("SELECT is_active FROM products WHERE id = ?").get(id) as {
        is_active: number;
      }
    ).is_active;

  it("rejects deactivate and activate without the owner token", async () => {
    const headers = await ownerHeaders();
    const id = await createProduct(headers, "كابل");

    const denied = await app.inject({
      method: "POST",
      url: `/api/v1/products/${id}/deactivate`,
    });
    expect(denied.statusCode).toBeGreaterThanOrEqual(400);
    expect(denied.statusCode).toBeLessThan(500);
    expect(isActive(id)).toBe(1);

    const ok = await app.inject({
      method: "POST",
      url: `/api/v1/products/${id}/deactivate`,
      headers,
    });
    expect(ok.statusCode).toBe(200);
    expect(isActive(id)).toBe(0);

    const deniedActivate = await app.inject({
      method: "POST",
      url: `/api/v1/products/${id}/activate`,
    });
    expect(deniedActivate.statusCode).toBeGreaterThanOrEqual(400);
    expect(deniedActivate.statusCode).toBeLessThan(500);
    expect(isActive(id)).toBe(0);
  });

  it("reactivates a product with the owner token", async () => {
    const headers = await ownerHeaders();
    const id = await createProduct(headers, "سماعة");
    await app.inject({
      method: "POST",
      url: `/api/v1/products/${id}/deactivate`,
      headers,
    });
    expect(isActive(id)).toBe(0);

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/products/${id}/activate`,
      headers,
    });
    expect(response.statusCode).toBe(200);
    expect(isActive(id)).toBe(1);
  });

  it("returns 404 when activating a product that does not exist", async () => {
    const headers = await ownerHeaders();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/products/9999/activate",
      headers,
    });
    expect(response.statusCode).toBe(404);
  });
});
