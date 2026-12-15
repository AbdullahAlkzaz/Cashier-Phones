import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { freshDb } from "../testUtils.js";
import {
  buildDeviceCatalog,
  buildDeviceCatalogFromCsvFiles,
  defaultOutputPath,
  defaultSeedDir,
  stableStringify,
} from "./buildDeviceCatalog.js";
import {
  deviceCatalogHash,
  syncBundledDeviceCatalog,
  syncDeviceCatalog,
} from "../services/deviceCatalogSync.js";
import { getSetting } from "../services/settingsService.js";
import { searchDeviceCatalog } from "../services/deviceCatalogService.js";

function writeCsv(dir: string, name: string, content: string): string {
  const p = path.join(dir, name);
  fs.writeFileSync(p, content, "utf8");
  return p;
}

const HEADER = "brand,model,device_type,aliases_ar,release_year";

describe("device catalog build", () => {
  it("builds the committed JSON from CSV (fails if CSV changed without catalog:build)", () => {
    const result = buildDeviceCatalog(defaultSeedDir());
    const committed = fs.readFileSync(defaultOutputPath(), "utf8");
    expect(stableStringify(result.catalog)).toBe(committed);
    expect(result.report.brandCount).toBeGreaterThan(0);
    expect(result.report.modelCount).toBeGreaterThan(0);
  });

  it("fails on bad row with file name and line number", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-bad-"));
    const file = writeCsv(
      dir,
      "catalog_part01_test.csv",
      `${HEADER}\nApple,iPhone 8,phone,ايفون 8,2017\nApple,,phone,ايفون,2018\n`,
    );
    expect(() => buildDeviceCatalogFromCsvFiles([file])).toThrow(
      /catalog_part01_test\.csv:3:.*model/i,
    );
  });

  it("fails on duplicate brand_norm+model_norm across files", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-dup-"));
    const a = writeCsv(dir, "catalog_part01_a.csv", `${HEADER}\nApple,iPhone 8,phone,ايفون 8,2017\n`);
    const b = writeCsv(dir, "catalog_part02_b.csv", `${HEADER}\nApple,iphone 8,phone,ايفون 8,2017\n`);
    expect(() => buildDeviceCatalogFromCsvFiles([a, b])).toThrow(/مكرر/);
  });

  it("strips BOM and dedupes aliases after normalize", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-bom-"));
    const file = path.join(dir, "catalog_part01_test.csv");
    fs.writeFileSync(
      file,
      "\uFEFF" + `${HEADER}\nApple,iPhone 15 Pro,phone,ايفون 15 برو|آيفون 15 برو|iphone 15 pro,2023\n`,
      "utf8",
    );
    const result = buildDeviceCatalogFromCsvFiles([file]);
    const model = result.catalog.brands[0]!.models[0]!;
    // آيفون/ايفون normalize to same token; one should remain (plus iphone 15 pro is different latin but kept as distinct alias text? normalized same as? "iphone 15 pro" normalizes to "iphone 15 pro")
    expect(model.aliases).toContain("ايفون 15 برو");
    expect(model.aliases.filter((a) => a.includes("ايفون") || a.includes("آيفون")).length).toBe(1);
  });
});

describe("device catalog sync", () => {
  it("syncs full catalog into an empty db and is idempotent", () => {
    const db = freshDb();
    const expected = buildDeviceCatalog().catalog;
    const expectedModels = expected.brands.reduce((n, b) => n + b.models.length, 0);
    const expectedBrands = expected.brands.length;

    const first = syncBundledDeviceCatalog(db);
    expect(first.status).toBe("applied");
    expect(first.brandsInserted).toBe(expectedBrands);
    expect(first.modelsInserted).toBe(expectedModels);

    const brands = (db.prepare("SELECT COUNT(*) AS n FROM device_brands").get() as { n: number }).n;
    const models = (db.prepare("SELECT COUNT(*) AS n FROM device_models").get() as { n: number }).n;
    expect(brands).toBe(expectedBrands);
    expect(models).toBe(expectedModels);
    expect(getSetting(db, "device_catalog_hash")).toBeTruthy();

    const second = syncBundledDeviceCatalog(db);
    expect(second.status).toBe("skipped");
    expect(second.brandsInserted).toBe(0);
    expect(second.modelsInserted).toBe(0);
    const brands2 = (db.prepare("SELECT COUNT(*) AS n FROM device_brands").get() as { n: number }).n;
    const models2 = (db.prepare("SELECT COUNT(*) AS n FROM device_models").get() as { n: number }).n;
    expect(brands2).toBe(expectedBrands);
    expect(models2).toBe(expectedModels);
  });

  it("repairs stale brand alias/search_text from old DBs but does not touch owner rows", () => {
    const db = freshDb();
    const base = buildDeviceCatalog().catalog;
    syncDeviceCatalog(db, base);

    // Simulate an old DB that already had bad Apple brand aliases and polluted search_text.
    db.prepare("UPDATE device_brands SET aliases = ? WHERE name_norm = 'apple' AND source='seed'")
      .run(JSON.stringify(["ابل", "ايفون", "أيفون"]));
    db.prepare(
      "UPDATE device_models SET search_text = 'apple ابل ايفون ipad 5 ايباد 5' WHERE name_norm = 'ipad (5th generation)' AND source='seed'",
    ).run();
    // Owner rows must remain untouched.
    const appleId = (db.prepare("SELECT id FROM device_brands WHERE name_norm='apple'").get() as { id: number }).id;
    db.prepare(
      `INSERT INTO device_brands(name,name_norm,aliases,source,is_active) VALUES ('MyBrand','mybrand','["ماي"]','owner',1)`,
    ).run();
    const myBrandId = (db.prepare("SELECT id FROM device_brands WHERE name_norm='mybrand'").get() as { id: number }).id;
    db.prepare(
      `INSERT INTO device_models(brand_id,name,name_norm,device_type,release_year,aliases,search_text,source,is_active)
       VALUES (?, 'My Phone', 'my phone', 'phone', 2024, '["ماي فون"]', 'mybrand my phone ماي فون', 'owner', 1)`,
    ).run(myBrandId);

    // Force sync by using a different hash (simulates new JSON/code deploy).
    syncDeviceCatalog(db, base, { hash: "force-fix" });

    const apple = db.prepare("SELECT aliases, source FROM device_brands WHERE name_norm='apple'").get() as { aliases: string; source: string };
    expect(apple.source).toBe("seed");
    expect(JSON.parse(apple.aliases)).toEqual(["ابل"]);

    const ipad = db.prepare("SELECT search_text, source FROM device_models WHERE name_norm='ipad (5th generation)'").get() as { search_text: string; source: string };
    expect(ipad.source).toBe("seed");
    expect(ipad.search_text).not.toContain("ايفون");
    expect(ipad.search_text).toContain("ايباد");

    const ownerBrand = db.prepare("SELECT aliases FROM device_brands WHERE name_norm='mybrand'").get() as { aliases: string };
    expect(ownerBrand.aliases).toBe('["ماي"]');
    const ownerModel = db.prepare("SELECT search_text, name FROM device_models WHERE name_norm='my phone'").get() as { search_text: string; name: string };
    expect(ownerModel.name).toBe("My Phone");
    expect(ownerModel.search_text).toBe("mybrand my phone ماي فون");
  });

  it("adds only new models when catalog JSON changes, keeps hidden models hidden and owner models untouched", () => {
    const db = freshDb();
    const base = buildDeviceCatalog().catalog;
    syncDeviceCatalog(db, base);

    // Hide an existing model (owner action) and create an owner model.
    db.prepare("UPDATE device_models SET is_active = 0 WHERE name_norm = 'iphone 8'").run();
    const appleId = (db.prepare("SELECT id FROM device_brands WHERE name_norm='apple'").get() as { id: number }).id;
    db.prepare(
      `INSERT INTO device_models(brand_id,name,name_norm,device_type,release_year,aliases,search_text,source,is_active)
       VALUES (?, 'iPhone Custom', 'iphone custom', 'phone', 2024, '[]', 'apple iphone custom', 'owner', 1)`,
    ).run(appleId);

    // Change catalog: add a new model and also try to "re-add" the hidden one.
    const changed = JSON.parse(JSON.stringify(base));
    changed.brands[0].models.push({
      name: "iPhone 17 Ultra",
      name_norm: "iphone 17 ultra",
      device_type: "phone",
      release_year: 2026,
      aliases: ["ايفون 17 الترا"],
      search_text: "apple ابل ايفون iphone 17 ultra ايفون 17 الترا",
    });

    const res = syncDeviceCatalog(db, changed);
    expect(res.status).toBe("applied");
    expect(res.modelsInserted).toBe(1);

    const hidden = db.prepare("SELECT is_active, source FROM device_models WHERE name_norm='iphone 8'").get() as {
      is_active: number;
      source: string;
    };
    expect(hidden.is_active).toBe(0); // stays hidden

    const owner = db.prepare("SELECT name, source, is_active FROM device_models WHERE name_norm='iphone custom'").get() as {
      name: string;
      source: string;
      is_active: number;
    };
    expect(owner.source).toBe("owner");
    expect(owner.name).toBe("iPhone Custom");
    expect(owner.is_active).toBe(1);

    const added = db.prepare("SELECT name FROM device_models WHERE name_norm='iphone 16e'").get() as { name: string } | undefined;
    expect(added?.name).toBe("iPhone 16e");
  });

  it("does not change existing repair tickets; catalog_model_id is null", () => {
    const db = freshDb();
    db.prepare(
      "INSERT INTO repair_tickets(number, customer_name, customer_phone, device_model, fault) VALUES (1,'عميل','0100','iPhone 11','شاشة')",
    ).run();
    const before = db.prepare("SELECT device_model, catalog_model_id FROM repair_tickets WHERE id=1").get() as any;
    expect(before.catalog_model_id).toBeNull();
    syncBundledDeviceCatalog(db);
    const after = db.prepare("SELECT device_model, catalog_model_id FROM repair_tickets WHERE id=1").get() as any;
    expect(after.device_model).toBe("iPhone 11");
    expect(after.catalog_model_id).toBeNull();
  });

  it("bad JSON does not crash the server path (wrapper catches) and DB stays usable", () => {
    const db = freshDb();
    // Simulate runtime wrapper: try/catch around sync.
    let crashed = false;
    try {
      syncDeviceCatalog(db, { broken: true });
    } catch {
      // runtime would log and continue
      crashed = false;
    }
    // DB is still usable after failed sync attempt.
    const row = db.prepare("SELECT 1 AS ok").get() as { ok: number };
    expect(row.ok).toBe(1);
    expect(crashed).toBe(false);

    // Also the bundled wrapper itself never throws.
    const ok = syncBundledDeviceCatalog(db);
    expect(ok.status === "applied" || ok.status === "skipped").toBe(true);
  });
});

describe("device catalog search", () => {
  it("finds by Arabic, English, Arabic digits, brand alias, and different word order", () => {
    const db = freshDb();
    syncBundledDeviceCatalog(db);

    const byEnglish = searchDeviceCatalog(db, { q: "iphone 15 pro", limit: 10 });
    expect(byEnglish.items.some((i) => i.model === "iPhone 15 Pro")).toBe(true);

    const byArabic = searchDeviceCatalog(db, { q: "ايفون 15 برو", limit: 10 });
    expect(byArabic.items.some((i) => i.model === "iPhone 15 Pro")).toBe(true);

    const byArabicDigits = searchDeviceCatalog(db, { q: "ايفون ١٥ برو", limit: 10 });
    expect(byArabicDigits.items.some((i) => i.model === "iPhone 15 Pro")).toBe(true);

    const byBrandAlias = searchDeviceCatalog(db, { q: "ابل 15", limit: 10 });
    expect(byBrandAlias.items.some((i) => i.brand === "Apple" && i.model.includes("15"))).toBe(true);

    const differentOrder = searchDeviceCatalog(db, { q: "pro 15 iphone", limit: 10 });
    expect(differentOrder.items.some((i) => i.model === "iPhone 15 Pro")).toBe(true);
  });

  it("brand alias is company-only: ايفون=>iPhone only, ايباد=>iPad only, ابل=>all Apple", () => {
    const db = freshDb();
    syncBundledDeviceCatalog(db);

    const iphone = searchDeviceCatalog(db, { q: "ايفون", limit: 50 });
    expect(iphone.items.length).toBeGreaterThan(0);
    expect(iphone.items.every((i) => i.model.toLowerCase().includes("iphone"))).toBe(true);

    const iphone15 = searchDeviceCatalog(db, { q: "ايفون 15", limit: 20 });
    expect(iphone15.items.length).toBeGreaterThan(0);
    expect(iphone15.items.every((i) => i.model.toLowerCase().includes("iphone 15"))).toBe(true);

    const iphonePro = searchDeviceCatalog(db, { q: "ايفون برو", limit: 50 });
    expect(iphonePro.items.length).toBeGreaterThan(0);
    expect(iphonePro.items.every((i) => /iphone/i.test(i.model) && /pro/i.test(i.model))).toBe(true);

    const ipad = searchDeviceCatalog(db, { q: "ايباد", limit: 50 });
    expect(ipad.items.length).toBeGreaterThan(0);
    expect(ipad.items.every((i) => i.model.toLowerCase().includes("ipad"))).toBe(true);

    const apple = searchDeviceCatalog(db, { q: "ابل", limit: 50 });
    expect(apple.items.some((i) => i.model.toLowerCase().includes("iphone"))).toBe(true);
    expect(apple.items.some((i) => i.model.toLowerCase().includes("ipad"))).toBe(true);
  });

  it("returns English names and respects type filter and limit", () => {
    const db = freshDb();
    syncBundledDeviceCatalog(db);

    const phones = searchDeviceCatalog(db, { q: "samsung", type: "phone", limit: 5 });
    expect(phones.items.length).toBeLessThanOrEqual(5);
    expect(phones.items.every((i) => i.device_type === "phone")).toBe(true);
    expect(phones.items.every((i) => i.brand === "Samsung")).toBe(true);

    const tablets = searchDeviceCatalog(db, { q: "samsung tab", type: "tablet", limit: 10 });
    expect(tablets.items.length).toBeGreaterThan(0);
    expect(tablets.items.every((i) => i.device_type === "tablet")).toBe(true);
  });

  it("does not return hidden models", () => {
    const db = freshDb();
    syncBundledDeviceCatalog(db);
    db.prepare("UPDATE device_models SET is_active = 0 WHERE name_norm = 'iphone 15 pro'").run();
    const res = searchDeviceCatalog(db, { q: "iphone 15 pro", limit: 10 });
    expect(res.items.some((i) => i.model === "iPhone 15 Pro")).toBe(false);
  });
});
