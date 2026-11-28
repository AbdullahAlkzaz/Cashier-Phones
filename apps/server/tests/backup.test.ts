import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { migrate, type Db } from "../src/db/index.js";
import { createLiveDb, type LiveDb } from "../src/db/liveDb.js";
import {
  FIRST_BACKUP_CHECK_MS,
  backupRoot,
  createBackup,
  listBackups,
  pruneBackups,
  restoreBackup,
  runBackupCheck,
  startBackupScheduler,
  validateBackup,
} from "../src/services/backupService.js";

const AT = new Date("2026-11-28T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const dailyCount = async (dataDir: string) =>
  (await listBackups(dataDir)).filter((item) => !item.is_safety).length;

async function waitForCount(dataDir: string, count: number): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if ((await dailyCount(dataDir)) === count) return;
    await wait(20);
  }
  throw new Error(`لم يصل عدد النسخ إلى ${count}`);
}

describe("backup includes images", () => {
  let root: string;
  let dataDir: string;
  let imageDir: string;
  let live: LiveDb;
  let db: Db;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-backup-"));
    dataDir = path.join(root, "data");
    imageDir = path.join(dataDir, "images");
    fs.mkdirSync(imageDir, { recursive: true });
    live = createLiveDb(path.join(dataDir, "cashier.db"));
    db = live.db;
    migrate(db);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  function putImage(name: string, content: string): void {
    fs.writeFileSync(path.join(imageDir, name), content);
  }

  function setting(value: string): void {
    db.prepare(
      "INSERT INTO settings(key,value) VALUES ('shop_name',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    ).run(value);
  }

  function settingValue(): string {
    return (db.prepare("SELECT value FROM settings WHERE key='shop_name'").get() as { value: string }).value;
  }

  it("creates one dated folder with the same database and images", async () => {
    setting("ورشة النور");
    putImage("product.webp", "full-bytes");
    putImage("product-thumb.webp", "thumb-bytes");

    const info = await createBackup({ db, dataDir, imageDir, at: AT });
    const dir = path.join(backupRoot(dataDir), info.id);

    expect(info.has_images).toBe(true);
    expect(fs.readFileSync(path.join(dir, "images", "product.webp"), "utf8")).toBe("full-bytes");
    expect(fs.readFileSync(path.join(dir, "images", "product-thumb.webp"), "utf8")).toBe("thumb-bytes");
    const snapshot = createLiveDb(path.join(dir, "cashier.db")).db;
    expect(
      (snapshot.prepare("SELECT value FROM settings WHERE key='shop_name'").get() as { value: string }).value,
    ).toBe("ورشة النور");
    snapshot.close();
    const listed = (await listBackups(dataDir))[0]!;
    expect(listed.id).toBe(info.id);
    expect(listed.has_images).toBe(true);
    expect(listed.is_safety).toBe(false);
    expect(listed.size_bytes).toBeGreaterThan(0);
    expect(listed.at).toBeTruthy();
    expect(JSON.stringify(listed)).not.toContain(dataDir);
  });

  it("takes a full safety backup before restoring", async () => {
    setting("قبل");
    putImage("logo.webp", "صورة قديمة");
    const info = await createBackup({ db, dataDir, imageDir, at: AT });
    setting("بعد");
    putImage("logo.webp", "صورة جديدة");

    const result = await restoreBackup({
      db,
      dataDir,
      imageDir,
      id: info.id,
      reloadDatabase: live.replaceFromFile,
    });

    expect(result.restored_images).toBe(true);
    expect(settingValue()).toBe("قبل");
    expect(fs.readFileSync(path.join(imageDir, "logo.webp"), "utf8")).toBe("صورة قديمة");
    const items = await listBackups(dataDir);
    const safety = items.find((item) => item.is_safety);
    expect(safety?.id).toContain(`pre-restore-${info.id}`);
    const safetyDir = path.join(backupRoot(dataDir), safety!.id);
    expect(fs.readFileSync(path.join(safetyDir, "images", "logo.webp"), "utf8")).toBe("صورة جديدة");
    const safetyDb = createLiveDb(path.join(safetyDir, "cashier.db")).db;
    expect(
      (safetyDb.prepare("SELECT value FROM settings WHERE key='shop_name'").get() as { value: string }).value,
    ).toBe("بعد");
    safetyDb.close();
  });

  it("restores an old backup without images and warns in Arabic", async () => {
    setting("قبل");
    putImage("logo.webp", "صورة الحالية");
    const info = await createBackup({ db, dataDir, imageDir, at: AT });
    fs.rmSync(path.join(backupRoot(dataDir), info.id, "images"), { recursive: true, force: true });

    setting("بعد");
    const result = await restoreBackup({
      db,
      dataDir,
      imageDir,
      id: info.id,
      reloadDatabase: live.replaceFromFile,
    });

    expect(result.restored_database).toBe(true);
    expect(result.restored_images).toBe(false);
    expect(result.warnings.join(" ")).toContain("هذه النسخة قديمة ولا تحتوي على الصور");
    expect(settingValue()).toBe("قبل");
    expect(fs.readFileSync(path.join(imageDir, "logo.webp"), "utf8")).toBe("صورة الحالية");
  });

  it("rejects a not-a-database backup before writing anything", async () => {
    const info = await createBackup({ db, dataDir, imageDir, at: AT });
    fs.writeFileSync(path.join(backupRoot(dataDir), info.id, "cashier.db"), "not a database");
    const before = await listBackups(dataDir);

    await expect(
      restoreBackup({ db, dataDir, imageDir, id: info.id, reloadDatabase: live.replaceFromFile }),
    ).rejects.toMatchObject({ code: "BACKUP_NOT_DATABASE" });
    expect((await listBackups(dataDir)).some((item) => item.is_safety)).toBe(false);
    expect(await listBackups(dataDir)).toHaveLength(before.length);
  });

  it("rejects a backup whose last migration is newer than the program", async () => {
    const info = await createBackup({ db, dataDir, imageDir, at: AT });
    const snapshot = createLiveDb(path.join(backupRoot(dataDir), info.id, "cashier.db")).db;
    snapshot.prepare("INSERT INTO _migrations(name) VALUES (?)").run("9999_future.sql");
    snapshot.close();

    await expect(
      restoreBackup({ db, dataDir, imageDir, id: info.id, reloadDatabase: live.replaceFromFile }),
    ).rejects.toMatchObject({ code: "BACKUP_NEWER_MIGRATION" });
    expect((await listBackups(dataDir)).some((item) => item.is_safety)).toBe(false);
  });

  it("rolls back database and images when a later restore step fails", async () => {
    setting("قبل");
    putImage("logo.webp", "صورة قديمة");
    const info = await createBackup({ db, dataDir, imageDir, at: AT });
    setting("بعد");
    putImage("logo.webp", "صورة جديدة");

    let calls = 0;
    const failingReload = (source: string) => {
      if (calls++ === 0) throw new Error("فشل متعمّد أثناء الاسترجاع");
      live.replaceFromFile(source);
    };
    await expect(
      restoreBackup({ db, dataDir, imageDir, id: info.id, reloadDatabase: failingReload }),
    ).rejects.toMatchObject({ code: "BACKUP_RESTORE_FAILED", messageAr: expect.any(String) });

    expect(settingValue()).toBe("بعد");
    expect(fs.readFileSync(path.join(imageDir, "logo.webp"), "utf8")).toBe("صورة جديدة");
    expect((await listBackups(dataDir)).some((item) => item.is_safety)).toBe(true);
  });

  it("ignores stale -wal and -shm files when replacing the database", async () => {
    setting("قبل");
    const info = await createBackup({ db, dataDir, imageDir, at: AT });

    const targetDir = path.join(root, "target");
    const targetImages = path.join(targetDir, "images");
    fs.mkdirSync(targetImages, { recursive: true });
    fs.cpSync(
      path.join(backupRoot(dataDir), info.id),
      path.join(backupRoot(targetDir), info.id),
      { recursive: true },
    );
    const targetFile = path.join(targetDir, "cashier.db");
    fs.writeFileSync(targetFile, "old-database-file");
    const wal = `${targetFile}-wal`;
    const shm = `${targetFile}-shm`;
    fs.writeFileSync(wal, "stale-wal");
    fs.writeFileSync(shm, "stale-shm");
    const reload = (source: string) => {
      fs.copyFileSync(source, targetFile);
      fs.rmSync(wal, { force: true });
      fs.rmSync(shm, { force: true });
    };

    await restoreBackup({
      db,
      dataDir: targetDir,
      imageDir: targetImages,
      id: info.id,
      reloadDatabase: reload,
    });

    const restored = createLiveDb(targetFile).db;
    expect(
      (restored.prepare("SELECT value FROM settings WHERE key='shop_name'").get() as { value: string }).value,
    ).toBe("قبل");
    restored.close();
    for (const file of [wal, shm]) {
      expect(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "").not.toContain("stale");
    }
  });

  it("stages a non-empty copy and reopens the original file if the swap fails", async () => {
    setting("قبل");
    const info = await createBackup({ db, dataDir, imageDir, at: AT });
    setting("بعد");
    const source = path.join(backupRoot(dataDir), info.id, "cashier.db");
    const copySpy = vi.spyOn(fs, "copyFileSync");
    const renameSpy = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
      throw new Error("فشل الاستبدال متعمّدًا");
    });

    expect(() => live.replaceFromFile(source)).toThrow("فشل الاستبدال متعمّدًا");
    expect(
      copySpy.mock.calls.some(([, destination]) =>
        String(destination).includes("cashier.db.restore-") &&
        !String(destination).includes("restore-original"),
      ),
    ).toBe(true);
    copySpy.mockRestore();
    renameSpy.mockRestore();

    expect(live.db.open).toBe(true);
    expect(settingValue()).toBe("بعد");
    expect(fs.readdirSync(dataDir).some((name) => name.includes(".restore-"))).toBe(false);
  });

  it("refuses an empty staged copy before closing the connection", async () => {
    setting("بعد");
    const empty = path.join(root, "empty.db");
    fs.writeFileSync(empty, "");

    expect(() => live.replaceFromFile(empty)).toThrow("ملف النسخة فارغ");
    expect(live.db.open).toBe(true);
    expect(settingValue()).toBe("بعد");
  });

  it("skips an image deleted during the copy without failing the backup", async () => {
    putImage("live.webp", "موجودة");
    fs.symlinkSync(path.join(imageDir, "gone.webp"), path.join(imageDir, "deleted.webp"));

    const info = await createBackup({ db, dataDir, imageDir, at: AT });

    expect(fs.existsSync(path.join(backupRoot(dataDir), info.id, "images", "live.webp"))).toBe(true);
    expect(info.warnings.join(" ")).toContain("حُذفت أثناء النسخ");
  });

  it("keeps one backup per day for 7 days and never deletes safety copies", async () => {
    for (let day = 1; day <= 9; day += 1) {
      await createBackup({ db, dataDir, imageDir, at: new Date(Date.UTC(2026, 0, day)) });
    }
    const safety = await createBackup({
      db,
      dataDir,
      imageDir,
      id: "pre-restore-20260101000000-000",
      skipRetention: true,
    });
    const now = new Date(Date.UTC(2026, 0, 9));
    const removed = await pruneBackups(backupRoot(dataDir), 7, now);
    const items = await listBackups(dataDir);

    expect(removed).not.toContain(safety.id);
    expect(items.some((item) => item.id === safety.id)).toBe(true);
    expect(items.filter((item) => !item.is_safety)).toHaveLength(7);
  });

  it("first check is delayed, then makes one backup when none exists", async () => {
    expect(FIRST_BACKUP_CHECK_MS).toBe(60_000);
    const stop = startBackupScheduler({
      db,
      dataDir,
      imageDir,
      firstCheckMs: 10,
      intervalMs: 60_000,
    });
    expect(await dailyCount(dataDir)).toBe(0);
    await waitForCount(dataDir, 1);
    stop();
  });

  it("a one-hour-old backup at the first check does not create a new one", async () => {
    const info = await createBackup({ db, dataDir, imageDir, at: AT });
    const dir = path.join(backupRoot(dataDir), info.id);
    const old = new Date(Date.now() - HOUR);
    fs.utimesSync(dir, old, old);

    const stop = startBackupScheduler({
      db,
      dataDir,
      imageDir,
      firstCheckMs: 10,
      intervalMs: 60_000,
    });
    await wait(150);
    stop();

    expect(await dailyCount(dataDir)).toBe(1);
  });

  it("three app opens in one day create one backup, never one per open", async () => {
    let now = AT.getTime();
    const options = { db, dataDir, imageDir, now: () => now };
    for (let open = 0; open < 3; open += 1) {
      const stop = startBackupScheduler({ ...options, intervalMs: 60_000 });
      expect((await listBackups(dataDir)).filter((item) => !item.is_safety)).toHaveLength(0);
      stop();
    }

    await runBackupCheck(options);
    expect((await listBackups(dataDir)).filter((item) => !item.is_safety)).toHaveLength(1);

    for (const hours of [1, 2, 4]) {
      now = AT.getTime() + hours * HOUR;
      await runBackupCheck(options);
      expect((await listBackups(dataDir)).filter((item) => !item.is_safety)).toHaveLength(1);
    }

    now = AT.getTime() + 25 * HOUR;
    await runBackupCheck(options);
    expect((await listBackups(dataDir)).filter((item) => !item.is_safety)).toHaveLength(2);
  });

  it("refuses a bad backup id", async () => {
    await expect(
      restoreBackup({
        db,
        dataDir,
        imageDir,
        id: "../escape",
        reloadDatabase: live.replaceFromFile,
      }),
    ).rejects.toMatchObject({ code: "BACKUP_INVALID_ID" });
  });
});

describe("backup routes", () => {
  it("requires the owner for manual backup and restore", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-backup-routes-"));
    const dataDir = path.join(root, "data");
    const imageDir = path.join(dataDir, "images");
    fs.mkdirSync(imageDir, { recursive: true });
    const live = createLiveDb(path.join(dataDir, "cashier.db"));
    migrate(live.db);
    const sessions = new OwnerSessions(() => 1_000_000);
    const app = await buildApp({
      db: live.db,
      dataDir,
      imageDir,
      sessions,
      reloadDatabase: live.replaceFromFile,
    });
    try {
      const denied = await app.inject({ method: "POST", url: "/api/v1/backups" });
      expect(denied.statusCode).toBe(403);
      expect(denied.json().code).toBeDefined();
      expect(denied.json().message_ar).toBeDefined();

      const headers = { "x-owner-token": sessions.create().token };
      const created = await app.inject({ method: "POST", url: "/api/v1/backups", headers });
      expect(created.statusCode).toBe(201);
      const id = (created.json() as { id: string }).id;
      const list = await app.inject({ method: "GET", url: "/api/v1/backups", headers });
      expect((list.json() as { items: unknown[] }).items).toHaveLength(1);
      const restored = await app.inject({
        method: "POST",
        url: `/api/v1/backups/${id}/restore`,
        headers,
      });
      expect(restored.statusCode).toBe(200);
    } finally {
      await app.close();
      live.db.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("restore against a live app", () => {
  let root: string;
  let dataDir: string;
  let imageDir: string;
  let live: LiveDb;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let headers: Record<string, string>;
  let reloadImpl: (source: string) => void | Promise<void>;

  const json = (response: { body: string }) => JSON.parse(response.body) as Record<string, any>;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-backup-live-"));
    dataDir = path.join(root, "data");
    imageDir = path.join(dataDir, "images");
    fs.mkdirSync(imageDir, { recursive: true });
    live = createLiveDb(path.join(dataDir, "cashier.db"));
    migrate(live.db);
    reloadImpl = live.replaceFromFile;
    const sessions = new OwnerSessions(() => 1_000_000);
    headers = { "x-owner-token": sessions.create().token };
    app = await buildApp({
      db: live.db,
      dataDir,
      imageDir,
      sessions,
      reloadDatabase: (source) => reloadImpl(source),
    });
  });

  afterEach(async () => {
    await app.close();
    live.db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  function addProduct(): number {
    const id = Number(
      live.db
        .prepare(
          "INSERT INTO products(name,type,cost_price,sale_price,qty) VALUES ('شاحن','accessory',500,1000,5)",
        )
        .run().lastInsertRowid,
    );
    live.db
      .prepare(
        "INSERT INTO stock_movements(product_id,qty_change,reason,unit_cost) VALUES (?,5,'purchase',500)",
      )
      .run(id);
    return id;
  }

  function sell(productId: number, requestId: string) {
    return app.inject({
      method: "POST",
      url: "/api/v1/sales",
      payload: {
        request_id: requestId,
        kind: "products",
        invoice_date: "2026-11-28",
        items: [{ kind: "product", product_id: productId, qty: 1, unit_price: 1000 }],
      },
    });
  }

  it("restores the first sale through the live app and can sell again", async () => {
    const productId = addProduct();
    expect((await sell(productId, "sale-1")).statusCode).toBe(201);

    const created = await app.inject({ method: "POST", url: "/api/v1/backups", headers });
    expect(created.statusCode).toBe(201);
    const id = (created.json() as { id: string }).id;

    expect((await sell(productId, "sale-2")).statusCode).toBe(201);
    const before = json(await app.inject({ url: "/api/v1/sales", headers }));
    expect(before.items).toHaveLength(2);

    const restored = await app.inject({
      method: "POST",
      url: `/api/v1/backups/${id}/restore`,
      headers,
    });
    expect(restored.statusCode).toBe(200);

    const after = json(await app.inject({ url: "/api/v1/sales", headers }));
    expect(after.items).toHaveLength(1);
    expect(after.items[0].number).toBe(1);

    const third = await sell(productId, "sale-3");
    expect(third.statusCode).toBe(201);
    expect(json(third).number).toBe(2);
    expect((await app.inject({ url: "/api/v1/sales", headers })).statusCode).toBe(200);
  });

  it("answers 503 for every other route while a restore is running", async () => {
    addProduct();
    const created = await app.inject({ method: "POST", url: "/api/v1/backups", headers });
    const id = (created.json() as { id: string }).id;

    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });
    reloadImpl = async (source) => {
      live.replaceFromFile(source);
      entered();
      await released;
    };

    const restorePromise = app.inject({
      method: "POST",
      url: `/api/v1/backups/${id}/restore`,
      headers,
    });
    await enteredPromise;

    const blocked = await app.inject({ url: "/api/v1/sales", headers });
    expect(blocked.statusCode).toBe(503);
    expect(blocked.json()).toMatchObject({
      code: "RESTORE_IN_PROGRESS",
      message_ar: "جارٍ استرجاع النسخة، حاول بعد لحظات",
    });

    release();
    expect((await restorePromise).statusCode).toBe(200);
    expect((await app.inject({ url: "/api/v1/sales", headers })).statusCode).toBe(200);
  });
});

describe("backup validation", () => {
  let root: string;
  let dataDir: string;
  let imageDir: string;
  let live: LiveDb;
  let db: Db;
  let logs: Array<{ reason: string; details?: Record<string, unknown> }>;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-validate-"));
    dataDir = path.join(root, "data");
    imageDir = path.join(dataDir, "images");
    fs.mkdirSync(imageDir, { recursive: true });
    live = createLiveDb(path.join(dataDir, "cashier.db"));
    db = live.db;
    migrate(db);
    logs = [];
  });

  afterEach(() => {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const log = (reason: string, details?: Record<string, unknown>) => {
    logs.push({ reason, details });
  };

  async function validBackupFile(): Promise<{ dir: string; file: string }> {
    const info = await createBackup({ db, dataDir, imageDir, at: AT });
    const dir = path.join(backupRoot(dataDir), info.id);
    return { dir, file: path.join(dir, "cashier.db") };
  }

  function corruptPage(file: string): void {
    const fd = fs.openSync(file, "r+");
    const bytes = Buffer.from("CORRUPTED-PAGE-".repeat(40));
    fs.writeSync(fd, bytes, 0, bytes.length, 8192);
    fs.closeSync(fd);
  }

  it("restores a WAL backup with thousands of fresh rows and leaves no -wal/-shm", async () => {
    const insert = db.prepare(
      "INSERT INTO transactions(account_id,direction,amount,kind,business_unit,at) VALUES (1,'in',100,'sale','shop','2026-11-28 09:00:00')",
    );
    db.transaction(() => {
      for (let i = 0; i < 5000; i += 1) insert.run();
    })();
    expect((db.prepare("SELECT COUNT(*) c FROM transactions").get() as { c: number }).c).toBe(5000);

    const info = await createBackup({ db, dataDir, imageDir, at: AT });
    const dir = path.join(backupRoot(dataDir), info.id);
    const sidecars = () => fs.readdirSync(dir).filter((name) => name.endsWith("-wal") || name.endsWith("-shm"));
    expect(sidecars()).toEqual([]);

    const result = await restoreBackup({
      db,
      dataDir,
      imageDir,
      id: info.id,
      reloadDatabase: live.replaceFromFile,
    });
    expect(result.restored_database).toBe(true);
    expect((db.prepare("SELECT COUNT(*) c FROM transactions").get() as { c: number }).c).toBe(5000);
    expect(sidecars()).toEqual([]);
  });

  it("reports EACCES distinctly", async () => {
    const { file } = await validBackupFile();
    fs.chmodSync(file, 0o000);
    try {
      expect(() => validateBackup(file, { log })).toThrow(
        expect.objectContaining({
          code: "BACKUP_ACCESS_DENIED",
          messageAr: "لا تملك صلاحية قراءة ملف النسخة الاحتياطية",
        }),
      );
    } finally {
      fs.chmodSync(file, 0o600);
    }
    expect(logs[0]?.reason).toBe("copy");
  });

  it("reports SQLITE_CANTOPEN distinctly", async () => {
    const { file } = await validBackupFile();
    expect(() =>
      validateBackup(file, {
        log,
        open: () => {
          const error = new Error("unable to open database file") as Error & { code: string };
          error.code = "SQLITE_CANTOPEN";
          throw error;
        },
      }),
    ).toThrow(
      expect.objectContaining({
        code: "BACKUP_CANT_OPEN",
        messageAr: "تعذر فتح ملف النسخة الاحتياطية",
      }),
    );
    expect(logs[0]?.reason).toBe("open");
  });

  it("reports NOTADB distinctly", async () => {
    const { file } = await validBackupFile();
    fs.writeFileSync(file, "not a database");
    expect(() => validateBackup(file, { log })).toThrow(
      expect.objectContaining({
        code: "BACKUP_NOT_DATABASE",
        messageAr: "الملف المختار ليس قاعدة بيانات صالحة",
      }),
    );
    expect(logs[0]?.reason).toBe("integrity_check");
  });

  it("reports a corrupt page distinctly", async () => {
    const { file } = await validBackupFile();
    corruptPage(file);
    expect(() => validateBackup(file, { log })).toThrow(
      expect.objectContaining({
        code: "BACKUP_CORRUPT",
        messageAr: "النسخة المختارة تالفة أو غير صالحة للاسترجاع",
      }),
    );
    expect(logs[0]?.reason).toBe("integrity_check");
  });

  it("reports an incomplete database distinctly", async () => {
    const empty = path.join(root, "empty.db");
    fs.writeFileSync(empty, "");
    expect(() => validateBackup(empty, { log })).toThrow(
      expect.objectContaining({
        code: "BACKUP_INCOMPLETE",
        messageAr: "النسخة ناقصة أو غير مكتملة",
      }),
    );
    expect(logs[0]?.reason).toBe("schema");
  });

  it("still reports a backup newer than the program with the real versions", async () => {
    const { file } = await validBackupFile();
    const snapshot = createLiveDb(file).db;
    snapshot.prepare("INSERT INTO _migrations(name) VALUES (?)").run("9999_future.sql");
    snapshot.close();
    expect(() => validateBackup(file, { log })).toThrow(
      expect.objectContaining({ code: "BACKUP_NEWER_MIGRATION" }),
    );
    expect(logs[0]).toMatchObject({ reason: "newer_migration" });
    expect(logs[0]?.details).toMatchObject({ lastBackup: "9999_future.sql" });
  });

  it("cleans up the temporary copy in finally on success and on failure", async () => {
    const before = fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith("cashier-validate-"));
    const { file } = await validBackupFile();
    validateBackup(file, { log });
    corruptPage(file);
    expect(() => validateBackup(file, { log })).toThrow();
    const after = fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith("cashier-validate-"));
    expect(after).toEqual(before);
  });
});
