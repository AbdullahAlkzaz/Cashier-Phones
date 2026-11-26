import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { createRepair } from "../src/services/repairsService.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeEach(async () => {
  db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('label_printer_host', '127.0.0.1')").run();
  app = await buildApp({ db, sessions: new OwnerSessions(() => 1_000_000) });
});
afterEach(async () => {
  await app.close();
  db.close();
});

describe("sticker for delivered tickets", () => {
  it("is refused with 409 REPAIR_DELIVERED and the ticket is untouched", async () => {
    const id = createRepair(db, {
      customer_name: "أحمد",
      customer_phone: "01012345678",
      device_model: "A15",
      fault: "شاشة",
    } as Parameters<typeof createRepair>[1]).id as number;

    const row = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND sql LIKE '%fault%' AND sql LIKE '%device_model%'")
      .get() as { name: string };
    db.prepare(`UPDATE ${row.name} SET status = 'delivered' WHERE id = ?`).run(id);

    const res = await app.inject({ method: "POST", url: `/api/v1/print/repairs/${id}/sticker` });
    expect(res.statusCode).toBe(409);
    const body = JSON.parse(res.body);
    expect(body.code).toBe("REPAIR_DELIVERED");
    expect(typeof body.message_ar).toBe("string");
    const after = db.prepare(`SELECT status FROM ${row.name} WHERE id = ?`).get(id) as { status: string };
    expect(after.status).toBe("delivered");
  });
});
