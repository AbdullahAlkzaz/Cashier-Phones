import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate, openDb, type Db } from "../src/db/index.js";
import { registerAccountsRoutes } from "../src/routes/accountsRoutes.js";

let db: Db;
let app: ReturnType<typeof Fastify>;

beforeEach(() => {
  db = openDb(":memory:");
  migrate(db);
  app = Fastify();
  const allow = async () => {};
  registerAccountsRoutes(app, {
    db,
    requireOwner: allow,
    requireDebts: allow,
    canViewSupplierBalances: () => true,
    requireExpense: allow,
    isOwner: () => true,
    isOwnerSession: () => true,
    isStaff: () => false,
    deviceName: () => "test",
  });
});
afterEach(async () => {
  await app.close();
  db.close();
});

const send = (amount: number, key?: string) =>
  app.inject({
    method: "POST",
    url: "/api/v1/accounts/transfers",
    headers: key ? { "x-idempotency-key": key } : {},
    payload: { from: "shop", to: "main", amount },
  });
const rows = () =>
  (db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE kind = 'transfer'").get() as { n: number }).n;
const KEY = "11111111-1111-4111-8111-111111111111";

describe("money write idempotency", () => {
  it("records a repeated request once and returns the first response", async () => {
    const first = await send(5000, KEY);
    const second = await send(5000, KEY);
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(second.json()).toEqual(first.json());
    expect(rows()).toBe(2); // one transfer = out + in
  });

  it("refuses the same key with different data, and allows a new key", async () => {
    await send(5000, KEY);
    const changed = await send(7000, KEY);
    expect(changed.statusCode).toBeGreaterThanOrEqual(400);
    expect(rows()).toBe(2);
    await send(5000, "22222222-2222-4222-8222-222222222222");
    expect(rows()).toBe(4);
  });

  it("keeps working for clients that send no key", async () => {
    await send(5000);
    await send(5000);
    expect(rows()).toBe(4);
  });
});
