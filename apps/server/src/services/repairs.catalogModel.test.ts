import { describe, expect, it } from "vitest";
import { AppError } from "../errors.js";
import { freshDb } from "../testUtils.js";
import { createRepair, getRepairById, updateRepair } from "./repairsService.js";

function seedCatalog(db: ReturnType<typeof freshDb>) {
  const brandId = Number(
    db.prepare("INSERT INTO device_brands(name,name_norm,aliases,source,is_active) VALUES ('Apple','apple','[]','seed',1)").run()
      .lastInsertRowid,
  );
  const modelId = Number(
    db
      .prepare(
        "INSERT INTO device_models(brand_id,name,name_norm,device_type,release_year,aliases,search_text,source,is_active) VALUES (?,?,?,?,?,'[]',?,'seed',1)",
      )
      .run(brandId, "iPhone 13 Pro", "iphone 13 pro", "phone", 2021, "apple iphone 13 pro")
      .lastInsertRowid,
  );
  return { brandId, modelId };
}

const BASE = {
  customer_name: "عميل",
  customer_phone: "01000000000",
  device_model: "iPhone 13 Pro",
  fault: "شاشة",
};

describe("repair catalog_model_id", () => {
  it("creates repair with valid catalog_model_id and stores it", () => {
    const db = freshDb();
    const { modelId } = seedCatalog(db);
    const created = createRepair(db, { ...BASE, catalog_model_id: modelId }) as any;
    expect(created.catalog_model_id).toBe(modelId);
    expect(created.device_model).toBe("iPhone 13 Pro");

    const audit = db.prepare("SELECT after_json FROM audit_log WHERE action='repair.create' ORDER BY id DESC LIMIT 1").get() as { after_json: string };
    const after = JSON.parse(audit.after_json);
    expect(after.catalog_model_id).toBe(modelId);
  });

  it("rejects missing catalog_model_id with {code,message_ar}", () => {
    const db = freshDb();
    expect(() => createRepair(db, { ...BASE, catalog_model_id: 999999 })).toThrow(AppError);
    try {
      createRepair(db, { ...BASE, catalog_model_id: 999999 });
    } catch (e) {
      const err = e as AppError;
      expect(err.code).toBe("REPAIR_CATALOG_MODEL_NOT_FOUND");
      expect(typeof err.messageAr).toBe("string");
      expect(err.messageAr.length).toBeGreaterThan(0);
    }
  });

  it("works without catalog_model_id like before", () => {
    const db = freshDb();
    const created = createRepair(db, BASE) as any;
    expect(created.catalog_model_id).toBeNull();
    expect(created.device_model).toBe("iPhone 13 Pro");
  });

  it("updates catalog_model_id (set and clear) and rejects invalid id", () => {
    const db = freshDb();
    const { modelId } = seedCatalog(db);
    const created = createRepair(db, BASE) as any;

    const set = updateRepair(db, created.id, { catalog_model_id: modelId }) as any;
    expect(set.catalog_model_id).toBe(modelId);

    const cleared = updateRepair(db, created.id, { catalog_model_id: null }) as any;
    expect(cleared.catalog_model_id).toBeNull();

    expect(() => updateRepair(db, created.id, { catalog_model_id: 888888 })).toThrow(AppError);
  });

  it("keeps old tickets unchanged (catalog_model_id stays null)", () => {
    const db = freshDb();
    // simulate old ticket inserted without catalog_model_id
    db.prepare(
      "INSERT INTO repair_tickets(number, customer_name, customer_phone, device_model, fault) VALUES (1,'قديم','0100','Nokia 1100','بطارية')",
    ).run();
    const row = db.prepare("SELECT device_model, catalog_model_id FROM repair_tickets WHERE id=1").get() as any;
    expect(row.device_model).toBe("Nokia 1100");
    expect(row.catalog_model_id).toBeNull();
    // reading through service still works
    const detail = getRepairById(db, 1) as any;
    expect(detail.device_model).toBe("Nokia 1100");
    expect(detail.catalog_model_id).toBeNull();
  });
});
