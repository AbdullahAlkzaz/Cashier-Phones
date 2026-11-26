import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { createRepair } from "../src/services/repairsService.js";
import { printRepairSticker, resetStickerPrintGuard } from "../src/services/print/printService.js";

let db: Db;

beforeEach(() => {
  db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('label_printer_host', '127.0.0.1')").run();
  resetStickerPrintGuard();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  resetStickerPrintGuard();
  db.close();
});

const id = () =>
  createRepair(db, { customer_name: "أحمد", customer_phone: "01012345678", device_model: "A15", fault: "شاشة مكسورة" } as Parameters<typeof createRepair>[1]).id as number;

describe("single print", () => {
  it("duplicate request within 3 s sends one job and returns the first result", async () => {
    const ticket = id();
    const sent: Buffer[] = [];
    const send = async (_t: unknown, p: Buffer) => { sent.push(p); };
    const [a, b] = await Promise.all([
      printRepairSticker(db, ticket, { send }),
      printRepairSticker(db, ticket, { send }),
    ]);
    expect(sent).toHaveLength(1);
    expect(a).toEqual(b);
    // sequential within 3s
    const again = await printRepairSticker(db, ticket, { send });
    expect(sent).toHaveLength(1);
    expect(again).toEqual(a);
    expect((sent[0]!.toString("latin1").match(/PRINT /g) ?? []).length).toBe(1);
  });

  it("second request within 3 s sends one job; after 3 s a new job is sent", async () => {
    const ticket = id();
    const sent: Buffer[] = [];
    const send = async (_t: unknown, p: Buffer) => { sent.push(p); };
    vi.setSystemTime(new Date("2026-11-27T10:00:00Z"));
    await printRepairSticker(db, ticket, { send });
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(2999);
    await printRepairSticker(db, ticket, { send });
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(1);
    await printRepairSticker(db, ticket, { send });
    expect(sent).toHaveLength(2);
  });
});
