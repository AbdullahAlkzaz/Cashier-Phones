import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { AppError } from "../src/errors.js";
import { createRepair, updateRepair } from "../src/services/repairsService.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
const json = (response: { body: string }) => JSON.parse(response.body) as Record<string, any>;

beforeEach(async () => {
  db = openDb(":memory:");
  migrate(db);
  app = await buildApp({ db, sessions: new OwnerSessions(() => 1_000_000) });
});
afterEach(async () => {
  await app.close();
  db.close();
});

const post = (url: string, payload: Record<string, unknown> = {}) =>
  app.inject({ method: "POST", url, payload });
const get = (url: string) => app.inject({ method: "GET", url });
const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as AppError).code;
  }
  return "NO_ERROR";
};
const base = {
  customer_name: "أحمد",
  customer_phone: "01012345678",
  device_model: "A15",
  fault: "شاشة مكسورة",
};
const stored = (id: number) =>
  db
    .prepare("SELECT lock_type, lock_code FROM repair_tickets WHERE id = ?")
    .get(id) as { lock_type: string; lock_code: string | null };

describe("repair lock type", () => {
  it("saves a gesture as dot numbers; the ticket keeps both fields", async () => {
    const created = json(await post("/api/v1/repairs", { ...base, lock_type: "pattern", lock_code: "1-5-9-8" }));
    expect(created).toMatchObject({ lock_type: "pattern", lock_code: "1-5-9-8" });
    expect(stored(created.id as number)).toEqual({ lock_type: "pattern", lock_code: "1-5-9-8" });

    const detail = json(await get(`/api/v1/repairs/${created.id}`));
    expect(detail).toMatchObject({ lock_type: "pattern", lock_code: "1-5-9-8" });
  });

  it("keeps a legacy ticket (text) exactly as it was", async () => {
    const created = json(await post("/api/v1/repairs", { ...base, lock_code: "1234" }));
    expect(created).toMatchObject({ lock_type: "text", lock_code: "1234" });
    const none = json(await post("/api/v1/repairs", base));
    expect(none).toMatchObject({ lock_type: "none", lock_code: null });
  });

  it("rejects a repeated dot, a bad format and a length outside 4..9", async () => {
    const repeated = await post("/api/v1/repairs", { ...base, lock_type: "pattern", lock_code: "1-5-5-8" });
    expect(repeated.statusCode).toBe(400);
    expect(json(repeated).fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "lock_code", message_ar: "لا يمكن تكرار نفس النقطة في النقش" }),
      ]),
    );

    for (const bad of ["1598", "1-2-3", "1-2-3-4-5-6-7-8-9-1", "0-1-2-3", "1-2-3-x"]) {
      const response = await post("/api/v1/repairs", { ...base, lock_type: "pattern", lock_code: bad });
      expect(response.statusCode, bad).toBe(400);
      expect(json(response).fields).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: "lock_code" })]),
      );
    }
    expect(
      (db.prepare("SELECT COUNT(*) AS n FROM repair_tickets").get() as { n: number }).n,
    ).toBe(0);
  });

  it("the service itself rejects a bad gesture and 'none' carrying a code", () => {
    expect(codeOf(() => createRepair(db, { ...base, lock_type: "pattern", lock_code: "1-5-5-8" }))).toBe(
      "REPAIR_LOCK_PATTERN_INVALID",
    );
    expect(codeOf(() => createRepair(db, { ...base, lock_type: "none", lock_code: "1234" }))).toBe(
      "REPAIR_LOCK_CODE_WITH_NONE",
    );
    expect(
      codeOf(() => createRepair(db, { ...base, lock_type: "text", lock_code: "x".repeat(33) })),
    ).toBe("REPAIR_LOCK_CODE_TOO_LONG");
    // A gesture without dots is still not a gesture.
    expect(codeOf(() => createRepair(db, { ...base, lock_type: "pattern" }))).toBe(
      "REPAIR_LOCK_PATTERN_INVALID",
    );
  });

  it("update changes the type; choosing none drops the code", async () => {
    const created = json(await post("/api/v1/repairs", { ...base, lock_type: "text", lock_code: "1234" }));

    const asPattern = json(
      await post(`/api/v1/repairs/${created.id}/update`, { lock_type: "pattern", lock_code: "1-5-9-8" }),
    );
    expect(asPattern).toMatchObject({ lock_type: "pattern", lock_code: "1-5-9-8" });

    // Switching to «بدون قفل» alone clears the stored pattern, and no value lands in the audit log.
    const asNone = json(await post(`/api/v1/repairs/${created.id}/update`, { lock_type: "none" }));
    expect(asNone).toMatchObject({ lock_type: "none", lock_code: null });
    expect(stored(created.id as number)).toEqual({ lock_type: "none", lock_code: null });

    const auditRow = db
      .prepare("SELECT after_json FROM audit_log WHERE action='repair.update' ORDER BY id DESC LIMIT 1")
      .get() as { after_json: string };
    const parsed = JSON.parse(auditRow.after_json) as { changed: string[] };
    expect([...parsed.changed].sort()).toEqual(["lock_code", "lock_type"]);
    expect(auditRow.after_json).not.toContain("1-5-9-8");

    expect(
      codeOf(() => updateRepair(db, created.id as number, { lock_type: "pattern", lock_code: "1-2-3" })),
    ).toBe("REPAIR_LOCK_PATTERN_INVALID");
  });

  it("the list never carries the lock fields; the detail keeps today's behaviour", async () => {
    const created = json(await post("/api/v1/repairs", { ...base, lock_type: "pattern", lock_code: "1-5-9-8" }));
    const list = json(await get("/api/v1/repairs?status=open"));
    expect(list.total).toBe(1);
    expect(list.items[0]).not.toHaveProperty("lock_code");
    expect(list.items[0]).not.toHaveProperty("lock_type");
    expect(JSON.stringify(list)).not.toContain("1-5-9-8");

    const detail = json(await get(`/api/v1/repairs/${created.id}`));
    expect(detail).toMatchObject({ lock_type: "pattern", lock_code: "1-5-9-8" });
  });
});
