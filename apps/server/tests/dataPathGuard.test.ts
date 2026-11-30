import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db/index.js";
import {
  isAppDataPath,
  testAppDataRoots,
  vitestDataDir,
} from "../src/db/pathGuard.js";
import { createLiveDb } from "../src/db/liveDb.js";
import { backupRoot } from "../src/services/backupService.js";
import { freshDb } from "../src/testUtils.js";

const roots = testAppDataRoots();
const blocked = /لا يمكن لاختبارات Vitest فتح بيانات التطبيق الحقيقية/;

describe("حارس مسارات بيانات التطبيق تحت Vitest", () => {
  it("يرفض فتح قواعد بيانات desktop وserver الحقيقية", () => {
    expect(isAppDataPath(path.join(roots.desktop, "cashier.db"))).toBe(true);
    expect(isAppDataPath(path.join(roots.server, "cashier.db"))).toBe(true);
    expect(() => openDb(path.join(roots.desktop, "cashier.db"))).toThrow(blocked);
    expect(() => openDb(path.join(roots.server, "cashier.db"))).toThrow(blocked);
    expect(() => createLiveDb(path.join(roots.desktop, "cashier.db"))).toThrow(blocked);
  });

  it("يرفض مجلدات النسخ الاحتياطي وإعدادات التطبيق الحقيقية", async () => {
    expect(() => backupRoot(roots.server)).toThrow(blocked);
    expect(() =>
      loadConfig({
        CASHIER_HOST: "127.0.0.1",
        CASHIER_DATA_DIR: roots.desktop,
      }),
    ).toThrow(blocked);

    const db = freshDb();
    try {
      await expect(buildApp({ db, dataDir: roots.desktop })).rejects.toThrow(blocked);
    } finally {
      db.close();
    }
  });

  it("يسمح بالمجلدات المؤقتة بشكل طبيعي", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-path-guard-"));
    try {
      const db = openDb(path.join(dir, "cashier.db"));
      expect(db.prepare("SELECT 1 AS ok").get()).toEqual({ ok: 1 });
      db.close();
      expect(isAppDataPath(vitestDataDir())).toBe(false);
      expect(backupRoot(dir)).toBe(path.join(dir, "backups"));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
