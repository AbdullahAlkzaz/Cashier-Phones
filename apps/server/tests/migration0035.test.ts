import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "../src/app.js";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { skipMigrations } from "../src/testUtils.js";

function tableSql(db: Db, name: string): string {
  return (
    (
      db
        .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?")
        .get(name) as { sql: string } | undefined
    )?.sql ?? ""
  );
}

function indexSql(db: Db, table: string): string[] {
  return (
    db
      .prepare(
        "SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name=? AND sql IS NOT NULL ORDER BY name",
      )
      .all(table) as Array<{ sql: string }>
  ).map((r) => r.sql);
}

function migrateTo(db: Db, stopBefore: string): void {
  const dir = fileURLToPath(new URL("../src/db/migrations", import.meta.url));
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const toSkip = files.filter((f) => f >= stopBefore);
  skipMigrations(db, toSkip);
  migrate(db);
}

function dbShape0034(db: Db): void {
  db.exec("DROP TABLE IF EXISTS customers");
  db.exec(`CREATE TABLE customers (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    is_active INTEGER NOT NULL DEFAULT 1,
    credit_limit INTEGER NOT NULL DEFAULT 0 CHECK (credit_limit >= 0)
  );`);
  db.exec("CREATE INDEX idx_customers_name ON customers(name);");
  db.exec("CREATE INDEX idx_customers_phone ON customers(phone);");
  db.exec("CREATE INDEX idx_customers_active_name ON customers(is_active, name);");
}

describe("0035 customer credit_limit nullable", () => {
  it("قاعدة طبّقت 0034 القديم ثم 0035 تقبل NULL ولا تغيّر الصفوف القديمة", () => {
    const db = openDb(":memory:");
    try {
      migrateTo(db, "0035_customer_credit_limit_nullable.sql");
      dbShape0034(db);
      db.prepare(
        "INSERT INTO customers(id,name,phone,notes,is_active,credit_limit,created_at) VALUES (1,'عميل قديم','010','ملاحظة',1,0,'2026-01-01T00:00:00Z')",
      ).run();
      db.prepare(
        "INSERT INTO customers(id,name,phone,notes,is_active,credit_limit,created_at) VALUES (2,'عميل بحد','011',NULL,1,50000,'2026-01-02T00:00:00Z')",
      ).run();
      const before = db
        .prepare(
          "SELECT id,name,phone,notes,is_active,credit_limit,created_at FROM customers ORDER BY id",
        )
        .all();

      db.prepare("DELETE FROM _migrations WHERE name = ?").run(
        "0035_customer_credit_limit_nullable.sql",
      );
      const applied = migrate(db);
      expect(applied).toContain("0035_customer_credit_limit_nullable.sql");
      expect(
        db
          .prepare(
            "SELECT id,name,phone,notes,is_active,credit_limit,created_at FROM customers ORDER BY id",
          )
          .all(),
      ).toEqual(before);

      expect(
        db
          .prepare(
            "INSERT INTO customers(name, credit_limit) VALUES ('عميل بلا حد', NULL)",
          )
          .run().changes,
      ).toBe(1);
      const created = db
        .prepare("SELECT credit_limit FROM customers WHERE name='عميل بلا حد'")
        .get() as { credit_limit: number | null };
      expect(created.credit_limit).toBeNull();
      expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("قاعدة جديدة من الصفر تعطي نفس مخطط customers تمامًا", () => {
    const fresh = openDb(":memory:");
    const upgraded = openDb(":memory:");
    try {
      migrate(fresh);
      migrateTo(upgraded, "0035_customer_credit_limit_nullable.sql");
      // force old 0034-era shape, then run 0035
      dbShape0034(upgraded);
      skipMigrations(upgraded, []); // no-op, table exists
      // apply 0035 only
      const dir = fileURLToPath(new URL("../src/db/migrations", import.meta.url));
      const sql = fs.readFileSync(path.join(dir, "0035_customer_credit_limit_nullable.sql"), "utf8");
      upgraded.pragma("foreign_keys = OFF");
      try {
        upgraded.transaction(() => {
          upgraded.exec(sql);
          upgraded.prepare("INSERT OR IGNORE INTO _migrations(name) VALUES (?)").run("0035_customer_credit_limit_nullable.sql");
        })();
      } finally {
        upgraded.pragma("foreign_keys = ON");
      }

      expect(tableSql(fresh, "customers")).toBe(tableSql(upgraded, "customers"));
      expect(indexSql(fresh, "customers")).toEqual(indexSql(upgraded, "customers"));
      expect(fresh.prepare("PRAGMA table_info(customers)").all()).toEqual(
        upgraded.prepare("PRAGMA table_info(customers)").all(),
      );
    } finally {
      fresh.close();
      upgraded.close();
    }
  });

  it("إضافة عميل جديد عبر API تنجح على قاعدة فيها 0034 القديم + 0035", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-0035-api-"));
    const file = path.join(dir, "test.db");
    const db = openDb(file);
    try {
      migrateTo(db, "0035_customer_credit_limit_nullable.sql");
      migrate(db);
    } finally {
      db.close();
    }

    const db2 = openDb(file);
    db2.prepare("DELETE FROM _migrations WHERE name = ?").run(
      "0035_customer_credit_limit_nullable.sql",
    );
    migrate(db2);
    const sessions = new OwnerSessions(() => 1_000_000);
    const app = await buildApp({ db: db2, sessions });
    try {
      const owner = sessions.create();
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/customers",
        headers: { "content-type": "application/json", "x-owner-token": owner.token },
        body: JSON.stringify({ name: "عميل API", credit_limit: null }),
      });
      expect(res.statusCode).toBe(201);
      expect(res.json().credit_limit).toBeNull();
    } finally {
      await app.close();
      db2.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
