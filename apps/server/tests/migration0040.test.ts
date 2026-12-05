import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { migrate, openDb, type Db } from "../src/db/index.js";
import { skipMigrations } from "../src/testUtils.js";

const MIGRATION = "0040_idempotency_keys.sql";
const dir = fileURLToPath(new URL("../src/db/migrations", import.meta.url));

function migrateTo(db: Db, stopBefore: string): void {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  skipMigrations(db, files.filter((f) => f >= stopBefore));
  migrate(db);
}

describe("0040 idempotency keys", () => {
  it("creates idempotency_keys with unique scope/key and leaves existing data intact", () => {
    const db = openDb(":memory:");
    try {
      migrateTo(db, MIGRATION);
      db.prepare(
        "INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES ('P', 'accessory', 100, 200, 5)",
      ).run();
      const before = db.prepare("SELECT COUNT(*) AS n FROM products").get() as { n: number };

      db.prepare("DELETE FROM _migrations WHERE name = ?").run(MIGRATION);
      expect(migrate(db)).toContain(MIGRATION);

      expect((db.prepare("SELECT COUNT(*) AS n FROM products").get() as { n: number }).n).toBe(before.n);

      db.prepare(
        "INSERT INTO idempotency_keys(scope,key,route,request_hash,response_json) VALUES (?,?,?,?,?)",
      ).run("u:1:d:1", "k1", "/api/v1/sales", "h1", '{"ok":true}');
      expect(() =>
        db
          .prepare(
            "INSERT INTO idempotency_keys(scope,key,route,request_hash,response_json) VALUES (?,?,?,?,?)",
          )
          .run("u:1:d:1", "k1", "/api/v1/sales", "h2", '{"ok":false}'),
      ).toThrow(/UNIQUE constraint failed/);

      // same key in different scope is allowed
      expect(() =>
        db
          .prepare(
            "INSERT INTO idempotency_keys(scope,key,route,request_hash,response_json) VALUES (?,?,?,?,?)",
          )
          .run("u:2:d:1", "k1", "/api/v1/sales", "h1", '{"ok":true}'),
      ).not.toThrow();
    } finally {
      db.close();
    }
  });
});
