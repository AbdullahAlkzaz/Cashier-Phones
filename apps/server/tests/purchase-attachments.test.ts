import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
let dir: string;
const json = (r: { body: string }) => JSON.parse(r.body) as Record<string, any>;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-att-"));
  db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT INTO suppliers(id, name) VALUES (1, 'مورد')").run();
  app = await buildApp({ db, sessions: new OwnerSessions(() => 1_000_000), imageDir: dir });
});
afterEach(async () => {
  await app.close();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function ownerHeaders(): Promise<Record<string, string>> {
  await app.inject({ method: "POST", url: "/api/v1/setup", payload: { password: "supersecret1" } });
  const unlocked = await app.inject({ method: "POST", url: "/api/v1/owner/unlock", payload: { password: "supersecret1" } });
  return { "x-owner-token": json(unlocked).token as string };
}

async function makeInvoice(headers: Record<string, string>): Promise<number> {
  const product = Number(
    db.prepare("INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES ('شاحن', 'accessory', 0, 0, 0)").run().lastInsertRowid,
  );
  const res = await app.inject({
    method: "POST", url: "/api/v1/purchases", headers,
    payload: { supplier_id: 1, kind: "products", invoice_date: "2026-11-19", items: [{ kind: "product", product_id: product, qty: 1, unit_cost: 1000 }] },
  });
  return json(res).id as number;
}

function multipartFile(buffer: Buffer, filename: string, type: string, field = "file") {
  const boundary = "cashier-test-boundary";
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { body: Buffer.concat([head, buffer, tail]), contentType: `multipart/form-data; boundary=${boundary}` };
}

const pdf = () => Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(100, 1)]);

async function upload(headers: Record<string, string>, id: number, buffer: Buffer, filename = "invoice.pdf", type = "application/pdf") {
  const m = multipartFile(buffer, filename, type);
  return app.inject({
    method: "POST", url: `/api/v1/purchases/${id}/attachments`,
    headers: { ...headers, "content-type": m.contentType }, payload: m.body,
  });
}

describe("purchase attachments", () => {
  it("uploads a PDF, lists it, and downloads the same bytes as an attachment", async () => {
    const headers = await ownerHeaders();
    const id = await makeInvoice(headers);
    const file = pdf();
    const res = await upload(headers, id, file);
    expect(res.statusCode).toBe(201);
    const att = json(res);
    expect(att.mime).toBe("application/pdf");
    expect(att.stored_path).toMatch(/^purchase-attachments\/\d+\/[0-9a-f-]+\.pdf$/);
    const list = await app.inject({ url: `/api/v1/purchases/${id}/attachments`, headers });
    expect(json(list)).toHaveLength(1);
    const dl = await app.inject({ url: `/api/v1/purchases/${id}/attachments/${att.id}`, headers });
    expect(dl.statusCode).toBe(200);
    expect(dl.headers["content-type"]).toContain("application/pdf");
    expect(String(dl.headers["content-disposition"])).toMatch(/^attachment/);
    expect(Buffer.compare(dl.rawPayload, file)).toBe(0);
  });

  it("rejects a fake file by content even with a .pdf name and pdf mime", async () => {
    const headers = await ownerHeaders();
    const id = await makeInvoice(headers);
    const res = await upload(headers, id, Buffer.from("<script>alert(1)</script>"));
    expect(res.statusCode).toBe(400);
    expect(json(res).code).toBe("ATTACHMENT_INVALID");
    expect(fs.existsSync(path.join(dir, "purchase-attachments"))).toBe(false);
  });

  it("rejects files larger than 10MB", async () => {
    const headers = await ownerHeaders();
    const id = await makeInvoice(headers);
    const big = Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(10 * 1024 * 1024)]);
    const res = await upload(headers, id, big);
    expect(res.statusCode).toBe(413);
  });

  it("allows at most 5 active attachments", async () => {
    const headers = await ownerHeaders();
    const id = await makeInvoice(headers);
    for (let i = 0; i < 5; i++) expect((await upload(headers, id, pdf())).statusCode).toBe(201);
    const sixth = await upload(headers, id, pdf());
    expect(sixth.statusCode).toBe(409);
    expect(json(sixth).code).toBe("ATTACHMENT_LIMIT");
    expect(fs.readdirSync(path.join(dir, "purchase-attachments", String(id)))).toHaveLength(5);
  });

  it("never uses the client file name in the stored path", async () => {
    const headers = await ownerHeaders();
    const id = await makeInvoice(headers);
    const res = await upload(headers, id, pdf(), "../../evil.pdf");
    expect(res.statusCode).toBe(201);
    const att = json(res);
    expect(att.stored_path).not.toContain("..");
    expect(att.stored_path).not.toContain("evil");
    expect(att.original_name).not.toContain("/");
    expect(fs.existsSync(path.join(dir, att.stored_path))).toBe(true);
  });

  it("rejects upload and delete without owner access", async () => {
    const headers = await ownerHeaders();
    const id = await makeInvoice(headers);
    const att = json(await upload(headers, id, pdf()));
    const m = multipartFile(pdf(), "a.pdf", "application/pdf");
    const anonUpload = await app.inject({
      method: "POST", url: `/api/v1/purchases/${id}/attachments`,
      headers: { "content-type": m.contentType }, payload: m.body,
    });
    expect([401, 403]).toContain(anonUpload.statusCode);
    const anonDelete = await app.inject({
      method: "DELETE", url: `/api/v1/purchases/${id}/attachments/${att.id}`,
      payload: { reason: "سبب تجريبي" },
    });
    expect([401, 403]).toContain(anonDelete.statusCode);
  });

  it("deletes with a mandatory reason, keeps the file on disk, and audits it", async () => {
    const headers = await ownerHeaders();
    const id = await makeInvoice(headers);
    const att = json(await upload(headers, id, pdf()));
    const noReason = await app.inject({ method: "DELETE", url: `/api/v1/purchases/${id}/attachments/${att.id}`, headers });
    expect(noReason.statusCode).toBe(400);
    const del = await app.inject({
      method: "DELETE", url: `/api/v1/purchases/${id}/attachments/${att.id}`,
      headers, payload: { reason: "رفع الملف الخطأ" },
    });
    expect(del.statusCode).toBe(204);
    expect(fs.existsSync(path.join(dir, att.stored_path))).toBe(true);
    expect(json(await app.inject({ url: `/api/v1/purchases/${id}/attachments`, headers }))).toHaveLength(0);
    const dl = await app.inject({ url: `/api/v1/purchases/${id}/attachments/${att.id}`, headers });
    expect(dl.statusCode).toBe(404);
    const row = db.prepare("SELECT after_json FROM audit_log WHERE action = 'purchase.attachment_delete'").get() as { after_json: string };
    expect(JSON.parse(row.after_json)).toEqual({ reason: "رفع الملف الخطأ" });
  });
});

describe("purchase attachments privacy", () => {
  it("hides list and download from non-owner requests", async () => {
    const headers = await ownerHeaders();
    const id = await makeInvoice(headers);
    const att = json(await upload(headers, id, pdf()));
    const list = await app.inject({ url: `/api/v1/purchases/${id}/attachments` });
    expect([401, 403]).toContain(list.statusCode);
    const dl = await app.inject({ url: `/api/v1/purchases/${id}/attachments/${att.id}` });
    expect([401, 403]).toContain(dl.statusCode);
  });
});
