import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
const json = (r: { body: string }) => JSON.parse(r.body) as Record<string, any>;

beforeEach(async () => {
  db = openDb(":memory:");
  migrate(db);
  app = await buildApp({ db, sessions: new OwnerSessions(() => 1_000_000) });
});
afterEach(async () => {
  await app.close();
  db.close();
});

async function ownerHeaders(): Promise<Record<string, string>> {
  await app.inject({
    method: "POST",
    url: "/api/v1/setup",
    payload: { password: "supersecret1" },
  });
  const unlocked = await app.inject({
    method: "POST",
    url: "/api/v1/owner/unlock",
    payload: { password: "supersecret1" },
  });
  return { "x-owner-token": json(unlocked).token as string };
}

const NATIONAL_ID = "29801011234567";
const SELLER = {
  name: "أحمد علي",
  phone: "0100 123-4567",
  national_id: NATIONAL_ID,
};
const IMEI_1 = "490154203237518";
const IMEI_2 = "356938035643809";
const IMEI_3 = "352099001761481";

function phoneItem(imei: string, brand = "iPhone", model = "12") {
  return {
    kind: "phone",
    unit_cost: 800000,
    phone: { brand, model, imei, condition: "used", sale_price: 0 },
  };
}

async function buyFromIndividual(
  headers: Record<string, string>,
  imeis: string[] = [IMEI_1],
  seller: Record<string, unknown> = SELLER,
) {
  return app.inject({
    method: "POST",
    url: "/api/v1/purchases",
    headers,
    payload: {
      kind: "phones",
      invoice_date: "2026-11-20",
      seller,
      items: imeis.map((imei) => phoneItem(imei)),
    },
  });
}

async function addSupplier(headers: Record<string, string>, name: string) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/suppliers",
    headers,
    payload: { name },
  });
  expect(res.statusCode, res.body).toBe(201);
  return json(res);
}

describe("purchases from individuals", () => {
  it("creates a phones invoice without a supplier and stores the seller on it", async () => {
    const headers = await ownerHeaders();
    const before = (
      db.prepare("SELECT COUNT(*) AS c FROM transactions").get() as { c: number }
    ).c;
    const res = await buyFromIndividual(headers, [IMEI_1, IMEI_2]);
    expect(res.statusCode, res.body).toBe(201);
    const invoice = json(res);
    expect(invoice.supplier_id).toBeNull();

    const row = db
      .prepare(
        "SELECT supplier_id, seller_name, seller_phone, seller_national_id FROM purchase_invoices WHERE id = ?",
      )
      .get(invoice.id) as Record<string, unknown>;
    expect(row.supplier_id).toBeNull();
    expect(row.seller_name).toBe("أحمد علي");
    expect(row.seller_phone).toBe("01001234567"); // spaces and dashes removed
    expect(row.seller_national_id).toBe(NATIONAL_ID);

    const phones = db
      .prepare("SELECT COUNT(*) AS c FROM phones WHERE imei IN (?, ?)")
      .get(IMEI_1, IMEI_2) as { c: number };
    expect(phones.c).toBe(2);
    const after = (
      db.prepare("SELECT COUNT(*) AS c FROM transactions").get() as { c: number }
    ).c;
    expect(after).toBeGreaterThan(before);
  });

  it("rejects invalid combinations and leaves nothing behind", async () => {
    const headers = await ownerHeaders();
    const supplier = await addSupplier(headers, "مورد تجاري");

    const badId = await buyFromIndividual(headers, [IMEI_1], {
      ...SELLER,
      national_id: "123",
    });
    expect(badId.statusCode).toBe(400);

    const withSupplier = await app.inject({
      method: "POST",
      url: "/api/v1/purchases",
      headers,
      payload: {
        kind: "phones",
        supplier_id: supplier.id,
        invoice_date: "2026-11-20",
        seller: SELLER,
        items: [phoneItem(IMEI_1)],
      },
    });
    expect(withSupplier.statusCode).toBe(400);

    const noSource = await app.inject({
      method: "POST",
      url: "/api/v1/purchases",
      headers,
      payload: {
        kind: "phones",
        invoice_date: "2026-11-20",
        items: [phoneItem(IMEI_1)],
      },
    });
    expect(noSource.statusCode).toBeGreaterThanOrEqual(400);

    const productsKind = await app.inject({
      method: "POST",
      url: "/api/v1/purchases",
      headers,
      payload: {
        kind: "products",
        invoice_date: "2026-11-20",
        seller: SELLER,
        items: [{ kind: "product", product_id: 1, qty: 1, unit_cost: 100 }],
      },
    });
    expect(productsKind.statusCode).toBe(400);

    expect(
      (db.prepare("SELECT COUNT(*) AS c FROM purchase_invoices").get() as { c: number })
        .c,
    ).toBe(0);
    expect(
      (db.prepare("SELECT COUNT(*) AS c FROM phones").get() as { c: number }).c,
    ).toBe(0);
  });

  it("keeps the individual endpoints owner-only", async () => {
    const headers = await ownerHeaders();
    const created = await buyFromIndividual(headers);
    expect(created.statusCode, created.body).toBe(201);
    const id = json(created).id as number;

    for (const url of [
      "/api/v1/individual-purchases",
      `/api/v1/individual-purchases/${id}`,
      "/api/v1/individual-purchases/lookup?phone=01001234567",
    ]) {
      const res = await app.inject({ method: "GET", url });
      expect([401, 403]).toContain(res.statusCode);
      expect(res.body).not.toContain(NATIONAL_ID);
    }
  });

  it("lists with a masked national id and searches by name, phone, national id and IMEI", async () => {
    const headers = await ownerHeaders();
    expect((await buyFromIndividual(headers, [IMEI_1])).statusCode).toBe(201);
    const supplier = await addSupplier(headers, "مورد تجاري");
    const supplierInvoice = await app.inject({
      method: "POST",
      url: "/api/v1/purchases",
      headers,
      payload: {
        kind: "phones",
        supplier_id: supplier.id,
        invoice_date: "2026-11-21",
        items: [phoneItem(IMEI_3, "Xiaomi", "Note")],
      },
    });
    expect(supplierInvoice.statusCode, supplierInvoice.body).toBe(201);

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/individual-purchases?page=1&page_size=20",
      headers,
    });
    expect(list.statusCode, list.body).toBe(200);
    const body = json(list);
    expect(body.total).toBe(1); // the supplier invoice is not included
    expect(body.items[0].national_id_masked).toBe("**********4567");
    expect(list.body).not.toContain(NATIONAL_ID);

    for (const search of ["أحمد", "01001234", "2980101", IMEI_1]) {
      const res = await app.inject({
        method: "GET",
        url: `/api/v1/individual-purchases?page=1&page_size=20&search=${encodeURIComponent(search)}`,
        headers,
      });
      expect(json(res).total, `search: ${search}`).toBe(1);
    }
    const none = await app.inject({
      method: "GET",
      url: "/api/v1/individual-purchases?page=1&page_size=20&search=zzz",
      headers,
    });
    expect(json(none).total).toBe(0);
  });

  it("returns the full detail to the owner and audits the view without storing the national id", async () => {
    const headers = await ownerHeaders();
    const created = await buyFromIndividual(headers, [IMEI_1, IMEI_2]);
    const id = json(created).id as number;

    const res = await app.inject({
      method: "GET",
      url: `/api/v1/individual-purchases/${id}`,
      headers,
    });
    expect(res.statusCode, res.body).toBe(200);
    const detail = json(res);
    expect(detail.seller.national_id).toBe(NATIONAL_ID);
    expect(detail.seller.name).toBe("أحمد علي");
    expect(detail.items).toHaveLength(2);

    const audit = JSON.stringify(db.prepare("SELECT * FROM audit_log").all());
    expect(audit).toContain("individual_purchase.view");
    expect(audit).not.toContain(NATIONAL_ID);
  });

  it("does not leak seller details through the regular purchases endpoints", async () => {
    const headers = await ownerHeaders();
    const created = await buyFromIndividual(headers);
    const id = json(created).id as number;

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/purchases?page=1&page_size=10&search=",
      headers,
    });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.body).not.toContain(NATIONAL_ID);
    expect(list.body).not.toContain("01001234567");

    const one = await app.inject({
      method: "GET",
      url: `/api/v1/purchases/${id}`,
      headers,
    });
    expect(one.statusCode, one.body).toBe(200);
    expect(one.body).not.toContain(NATIONAL_ID);
    expect(one.body).not.toContain("01001234567");
  });

  it("looks up a seller by phone to prefill the next purchase", async () => {
    const headers = await ownerHeaders();
    await buyFromIndividual(headers, [IMEI_1]);

    const found = await app.inject({
      method: "GET",
      url: "/api/v1/individual-purchases/lookup?phone=0100-123-4567",
      headers,
    });
    expect(found.statusCode, found.body).toBe(200);
    expect(json(found).found).toBe(true);
    expect(json(found).name).toBe("أحمد علي");
    expect(json(found).national_id).toBe(NATIONAL_ID);
    expect(json(found).invoices).toHaveLength(1);

    const unknown = await app.inject({
      method: "GET",
      url: "/api/v1/individual-purchases/lookup?phone=01999999999",
      headers,
    });
    expect(json(unknown).found).toBe(false);
  });

  it("allows editing the notes of an individual invoice but not linking it to a supplier", async () => {
    const headers = await ownerHeaders();
    const supplier = await addSupplier(headers, "مورد تجاري");
    const created = await buyFromIndividual(headers);
    const id = json(created).id as number;

    const notes = await app.inject({
      method: "PATCH",
      url: `/api/v1/purchases/${id}`,
      headers,
      payload: { notes: "ملاحظة", reason: "تعديل ملاحظة" },
    });
    expect(notes.statusCode, notes.body).toBe(200);
    expect(json(notes).notes).toBe("ملاحظة");

    const relink = await app.inject({
      method: "PATCH",
      url: `/api/v1/purchases/${id}`,
      headers,
      payload: { supplier_id: supplier.id, reason: "ربط بمورد" },
    });
    expect(relink.statusCode).toBe(409);
  });
});
