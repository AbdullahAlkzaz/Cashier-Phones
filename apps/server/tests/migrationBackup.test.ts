import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { migrate, openDb, type Db } from "../src/db/index.js";

describe("migration backup", () => {
  it("copies the database before applying pending migrations", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-backup-"));
    const dbFile = path.join(dir, "cashier.db");
    const db = openDb(dbFile);
    const backup = path.join(dir, "cashier.db.bak-before-0001_init.sql");
    expect(fs.existsSync(backup)).toBe(false);
    migrate(db);
    expect(fs.existsSync(backup)).toBe(true);
    db.close();
  });
});
