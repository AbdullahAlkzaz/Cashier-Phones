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

async function addSupplier(
  headers: Record<string, string>,
  payload: Record<string, unknown>,
) {
  return app.inject({
    method: "POST",
    url: "/api/v1/suppliers",
    headers,
    payload,
  });
}

async function listSuppliers(headers: Record<string, string>, query = "") {
  return json(
    await app.inject({ url: "/api/v1/suppliers" + query, headers }),
  ) as unknown as Array<Record<string, any>>;
}

describe("suppliers", () => {
  it("requires owner access for every supplier endpoint", async () => {
    const calls: Array<{
      method: "GET" | "POST" | "PATCH";
      url: string;
      payload?: object;
    }> = [
      { method: "GET", url: "/api/v1/suppliers" },
      { method: "POST", url: "/api/v1/suppliers", payload: { name: "مورد" } },
      { method: "PATCH", url: "/api/v1/suppliers/1", payload: { phone: "1" } },
      {
        method: "PATCH",
        url: "/api/v1/suppliers/1/status",
        payload: { is_active: false },
      },
    ];
    for (const call of calls) {
      const res = await app.inject(call);
      expect(res.statusCode, call.method + " " + call.url).toBe(403);
    }
  });

  it("creates with all fields, trims, stores empty text as null, and searches by name, phone and business", async () => {
    const headers = await ownerHeaders();
    const res = await addSupplier(headers, {
      name: "  مورد الجملة  ",
      phone: "0100",
      address: "الإسكندرية",
      business: "إكسسوارات",
      notes: "",
    });
    expect(res.statusCode).toBe(201);
    const created = json(res);
    expect(created.name).toBe("مورد الجملة");
    expect(created.address).toBe("الإسكندرية");
    expect(created.business).toBe("إكسسوارات");
    expect(created.notes).toBeNull();
    expect(created.is_active).toBe(1);
    expect(await listSuppliers(headers, "?search=0100")).toHaveLength(1);
    expect(
      await listSuppliers(headers, "?search=" + encodeURIComponent("إكسسوارات")),
    ).toHaveLength(1);
    expect(
      await listSuppliers(headers, "?search=" + encodeURIComponent("الجملة")),
    ).toHaveLength(1);
    expect(
      await listSuppliers(headers, "?search=" + encodeURIComponent("غير موجود")),
    ).toHaveLength(0);
  });

  it("rejects duplicate names ignoring letter case, also when created from an invoice", async () => {
    const headers = await ownerHeaders();
    expect((await addSupplier(headers, { name: "Ali" })).statusCode).toBe(201);
    const dup = await addSupplier(headers, { name: "ali" });
    expect(dup.statusCode).toBe(409);
    expect(json(dup).code).toBe("DUPLICATE_SUPPLIER");
    db.prepare(
      "INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES ('شاحن', 'accessory', 0, 0, 0)",
    ).run();
    const invoice = await app.inject({
      method: "POST",
      url: "/api/v1/purchases",
      headers,
      payload: {
        new_supplier: { name: "ALI" },
        kind: "products",
        invoice_date: "2026-11-20",
        items: [{ kind: "product", product_id: 1, qty: 1, unit_cost: 1000 }],
      },
    });
    expect(invoice.statusCode).toBe(409);
    expect(json(invoice).code).toBe("DUPLICATE_SUPPLIER");
  });

  it("updates fields, clears a field with an empty string, audits, and rejects no-change and duplicate rename", async () => {
    const headers = await ownerHeaders();
    const a = json(
      await addSupplier(headers, { name: "أ", phone: "111", address: "س" }),
    );
    const b = json(await addSupplier(headers, { name: "ب" }));
    const upd = await app.inject({
      method: "PATCH",
      url: "/api/v1/suppliers/" + a.id,
      headers,
      payload: { phone: "222", address: "" },
    });
    expect(upd.statusCode).toBe(200);
    expect(json(upd).phone).toBe("222");
    expect(json(upd).address).toBeNull();
    expect(json(upd).updated_at).not.toBeNull();
    const same = await app.inject({
      method: "PATCH",
      url: "/api/v1/suppliers/" + a.id,
      headers,
      payload: { phone: "222" },
    });
    expect(same.statusCode).toBe(400);
    expect(json(same).code).toBe("SUPPLIER_NO_CHANGE");
    const rename = await app.inject({
      method: "PATCH",
      url: "/api/v1/suppliers/" + a.id,
      headers,
      payload: { name: b.name },
    });
    expect(rename.statusCode).toBe(409);
    expect(json(rename).code).toBe("DUPLICATE_SUPPLIER");
    const missing = await app.inject({
      method: "PATCH",
      url: "/api/v1/suppliers/999",
      headers,
      payload: { phone: "1" },
    });
    expect(missing.statusCode).toBe(404);
    const unknownField = await app.inject({
      method: "PATCH",
      url: "/api/v1/suppliers/" + a.id,
      headers,
      payload: { is_active: false },
    });
    expect(unknownField.statusCode).toBe(400);
    const row = db
      .prepare(
        "SELECT before_json, after_json FROM audit_log WHERE action = 'supplier.update'",
      )
      .all() as Array<{ before_json: string; after_json: string }>;
    expect(row).toHaveLength(1);
    expect(JSON.parse(row[0]!.before_json).phone).toBe("111");
    expect(JSON.parse(row[0]!.after_json).phone).toBe("222");
  });

  it("deactivates with an optional reason, hides from the default list, and reactivates", async () => {
    const headers = await ownerHeaders();
    const s = json(await addSupplier(headers, { name: "مورد" }));
    const off = await app.inject({
      method: "PATCH",
      url: "/api/v1/suppliers/" + s.id + "/status",
      headers,
      payload: { is_active: false, reason: "توقف التعامل" },
    });
    expect(off.statusCode).toBe(200);
    expect(json(off).is_active).toBe(0);
    expect(await listSuppliers(headers)).toHaveLength(0);
    expect(await listSuppliers(headers, "?status=inactive")).toHaveLength(1);
    expect(await listSuppliers(headers, "?status=all")).toHaveLength(1);
    const audited = db
      .prepare(
        "SELECT after_json FROM audit_log WHERE action = 'supplier.deactivate'",
      )
      .get() as { after_json: string };
    expect(JSON.parse(audited.after_json).reason).toBe("توقف التعامل");
    const again = await app.inject({
      method: "PATCH",
      url: "/api/v1/suppliers/" + s.id + "/status",
      headers,
      payload: { is_active: false },
    });
    expect(again.statusCode).toBe(400);
    const on = await app.inject({
      method: "PATCH",
      url: "/api/v1/suppliers/" + s.id + "/status",
      headers,
      payload: { is_active: true },
    });
    expect(json(on).is_active).toBe(1);
    expect(await listSuppliers(headers)).toHaveLength(1);
  });

  it("blocks an inactive supplier on new invoices, and on invoice edits only when the supplier is changed", async () => {
    const headers = await ownerHeaders();
    const a = json(await addSupplier(headers, { name: "أ" }));
    const b = json(await addSupplier(headers, { name: "ب" }));
    db.prepare(
      "INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES ('شاحن', 'accessory', 0, 0, 0)",
    ).run();
    const payload = (supplierId: number) => ({
      supplier_id: supplierId,
      kind: "products",
      invoice_date: "2026-11-20",
      items: [{ kind: "product", product_id: 1, qty: 1, unit_cost: 1000 }],
    });
    const invoice = json(
      await app.inject({
        method: "POST",
        url: "/api/v1/purchases",
        headers,
        payload: payload(a.id),
      }),
    );
    expect(invoice.supplier_id).toBe(a.id);
    for (const id of [a.id, b.id])
      await app.inject({
        method: "PATCH",
        url: "/api/v1/suppliers/" + id + "/status",
        headers,
        payload: { is_active: false },
      });
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/purchases",
      headers,
      payload: payload(a.id),
    });
    expect(created.statusCode).toBe(409);
    expect(json(created).code).toBe("SUPPLIER_INACTIVE");
    const notesOnly = await app.inject({
      method: "PATCH",
      url: "/api/v1/purchases/" + invoice.id,
      headers,
      payload: { notes: "ملاحظة", reason: "تحديث الملاحظات" },
    });
    expect(notesOnly.statusCode).toBe(200);
    const changed = await app.inject({
      method: "PATCH",
      url: "/api/v1/purchases/" + invoice.id,
      headers,
      payload: { supplier_id: b.id, reason: "تغيير المورد" },
    });
    expect(changed.statusCode).toBe(409);
    expect(json(changed).code).toBe("SUPPLIER_INACTIVE");
  });
});
