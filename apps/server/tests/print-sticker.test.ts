import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { createRepair, getRepairById } from "../src/services/repairsService.js";
import { buildRepairStickerJob, printRepairSticker } from "../src/services/print/printService.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
const sent: Buffer[] = [];
const send = async (_t: unknown, payload: Buffer) => { sent.push(payload); };

beforeEach(async () => {
  sent.length = 0;
  db = openDb(":memory:"); migrate(db);
  db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('label_printer_host', '127.0.0.1')").run();
  app = await buildApp({ db, sessions: new OwnerSessions(() => 1_000_000) });
});
afterEach(async () => { await app.close(); db.close(); });

const ticket = (extra: Record<string, unknown> = {}) =>
  createRepair(db, { customer_name: "أحمد", customer_phone: "01012345678", device_model: "A15", fault: "شاشة مكسورة", ...extra } as Parameters<typeof createRepair>[1]).id as number;

describe("repair sticker printing", () => {
  it("builds one TSPL job sized 30x40mm with a 240x320 bitmap", async () => {
    const id = ticket();
    await printRepairSticker(db, id, { send });
    expect(sent).toHaveLength(1);
    const text = sent[0]!.toString("latin1");
    expect(text.startsWith("SIZE 30 mm,40 mm\r\n")).toBe(true);
    expect(text).toContain("BITMAP 0,0,30,320,0,");
    expect(text.endsWith("PRINT 1,1\r\n")).toBe(true);
  });

  it("handles a very long Arabic name and fault without overflowing", async () => {
    const id = ticket({
      customer_name: "محمد عبد الرحمن إبراهيم السيد الشناوي الحديدي ".repeat(2),
      fault: "الجهاز لا يشحن وتظهر شاشة سوداء بعد فترة قصيرة مع سخونة شديدة وصوت غريب من السماعة ".repeat(4),
    });
    const { png, payload } = await buildRepairStickerJob(db, id);
    const head = "SIZE 30 mm,40 mm\r\nGAP 2 mm,0 mm\r\nDIRECTION 0\r\nCLS\r\nBITMAP 0,0,30,320,0,".length;
    expect(payload.length).toBe(head + 30 * 320 + "\r\nPRINT 1,1\r\n".length);
    const dir = fileURLToPath(new URL("./.out/", import.meta.url));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${dir}sticker-long.png`, png);
  });

  it("returns a structured error when the label printer is not configured, and the ticket stays saved", async () => {
    const id = ticket();
    db.prepare("UPDATE settings SET value = '' WHERE key = 'label_printer_host'").run();
    const res = await app.inject({ method: "POST", url: `/api/v1/print/repairs/${id}/sticker` });
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.code).toBe("PRINTER_NOT_CONFIGURED");
    expect(typeof body.message_ar).toBe("string");
    expect(getRepairById(db, id)).toMatchObject({ id, fault: "شاشة مكسورة" });
  });
});
