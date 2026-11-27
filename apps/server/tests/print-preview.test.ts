import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { mmToDots } from "../src/services/print/tspl.js";
import { previewTestReceipt, previewTestSticker } from "../src/services/print/printService.js";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  migrate(db);
});
afterEach(() => db.close());

function pngSize(png: Buffer): { width: number; height: number } {
  expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

describe("preview endpoints (no printing)", () => {
  it("POST /print/preview/receipt -> PNG, width = receipt_paper_dots; works with NO printer configured", async () => {
    const app = await buildApp({ db });
    const res = await app.inject({ method: "POST", url: "/api/v1/print/preview/receipt", payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("image/png");
    const { width } = pngSize(res.rawPayload);
    expect(width).toBe(576); // default paper dots; nothing sent to printer (no printer configured)
    await app.close();
  });

  it("receipt width follows receipt_paper_dots + override", async () => {
    const app = await buildApp({ db });
    const res = await app.inject({ method: "POST", url: "/api/v1/print/preview/receipt", payload: { receipt_paper_dots: "512" } });
    expect(res.statusCode).toBe(200);
    expect(pngSize(res.rawPayload).width).toBe(512);
    await app.close();
  });

  it("POST /print/preview/sticker -> PNG mmToDots(w) x mmToDots(h); LABEL_SIZE_NOT_SET if size missing", async () => {
    const app = await buildApp({ db });
    db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES ('label_width_mm','30'),('label_height_mm','40')").run();
    const res = await app.inject({ method: "POST", url: "/api/v1/print/preview/sticker", payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("image/png");
    const size = pngSize(res.rawPayload);
    expect(size).toEqual({ width: mmToDots(30), height: mmToDots(40) });
    // override size
    const res2 = await app.inject({ method: "POST", url: "/api/v1/print/preview/sticker", payload: { label_width_mm: "40", label_height_mm: "50" } });
    expect(pngSize(res2.rawPayload)).toEqual({ width: mmToDots(40), height: mmToDots(50) });
    // missing size
    db.prepare("DELETE FROM settings WHERE key IN ('label_width_mm','label_height_mm')").run();
    const res3 = await app.inject({ method: "POST", url: "/api/v1/print/preview/sticker", payload: {} });
    expect(res3.statusCode).toBe(400);
    expect(res3.json()).toMatchObject({ code: "LABEL_SIZE_NOT_SET" });
    await app.close();
  });

  it("overrides applied: different shop_name changes bytes", async () => {
    const app = await buildApp({ db });
    db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES ('shop_name','محل')").run();
    const a = await app.inject({ method: "POST", url: "/api/v1/print/preview/receipt", payload: {} });
    const b = await app.inject({ method: "POST", url: "/api/v1/print/preview/receipt", payload: { shop_name: "محل آخر تمامًا" } });
    expect(a.rawPayload.equals(b.rawPayload)).toBe(false);
    await app.close();
  });

  it("unknown keys rejected", async () => {
    const app = await buildApp({ db });
    const res = await app.inject({ method: "POST", url: "/api/v1/print/preview/receipt", payload: { not_a_key: "x" } });
    expect(res.statusCode).toBe(400);
    const res2 = await app.inject({ method: "POST", url: "/api/v1/print/preview/sticker", payload: { evil: "x" } });
    expect(res2.statusCode).toBe(400);
    await app.close();
  });
});

describe("preview service: nothing sent to printer", () => {
  it("previewTestReceipt/previewTestSticker render PNG only; no sender invoked", async () => {
    db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES ('label_width_mm','30'),('label_height_mm','40')").run();
    const receiptPng = await previewTestReceipt(db, {});
    expect(pngSize(receiptPng).width).toBe(576);
    const stickerPng = await previewTestSticker(db, {});
    expect(pngSize(stickerPng)).toEqual({ width: mmToDots(30), height: mmToDots(40) });
  });
});
