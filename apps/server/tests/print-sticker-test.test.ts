import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { printTestSticker } from "../src/services/print/printService.js";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('label_printer_host', '127.0.0.1')").run();
});
afterEach(() => db.close());

describe("test sticker", () => {
  it("sends one TSPL job", async () => {
    const sent: Buffer[] = [];
    await printTestSticker(db, { send: async (_t: unknown, p: Buffer) => { sent.push(p); } });
    expect(sent).toHaveLength(1);
    const text = sent[0]!.toString("latin1");
    expect(text).toContain("BITMAP 0,0,30,320,0,");
    expect(text).toContain("PRINT 1,1");
    expect(text.match(/PRINT /g)).toHaveLength(1);
  });

  it("calibration print keeps one PRINT 1,1 and one label", async () => {
    const sent: Buffer[] = [];
    await printTestSticker(db, { send: async (_t: unknown, p: Buffer) => { sent.push(p); } });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.toString("latin1").match(/PRINT /g)).toHaveLength(1);
  });
});
