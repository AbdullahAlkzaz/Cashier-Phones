import { describe, expect, it } from "vitest";
import { buildRepairEditBody, repairEditCatalogPatch } from "./repairEditCatalog";

describe("repairEditCatalogPatch/buildRepairEditBody", () => {
  it("يحذف catalog_model_id من الجسم عندما لم يتغير موديل الجهاز", () => {
    const base = { device_model: "iPhone 11", fault: "شاشة" };
    const patch = repairEditCatalogPatch({
      originalDeviceModel: "iPhone 11",
      currentDeviceModel: "iPhone 11",
      catalogModelId: null,
    });

    expect(patch.kind).toBe("unchanged");
    const body = buildRepairEditBody(base, patch);
    expect(body).toEqual(base);
    expect("catalog_model_id" in body).toBe(false);
  });

  it("يرسل catalog_model_id عند اختيار موديل من الكتالوج", () => {
    const base = { device_model: "Apple iPhone 15 Pro", fault: "شاشة" };
    const patch = repairEditCatalogPatch({
      originalDeviceModel: "iPhone 11",
      currentDeviceModel: "Apple iPhone 15 Pro",
      catalogModelId: 77,
    });

    expect(patch).toEqual({ kind: "picked", catalog_model_id: 77 });
    expect(buildRepairEditBody(base, patch)).toEqual({ ...base, catalog_model_id: 77 });
  });

  it("يرسل catalog_model_id=null عند تعديل يدوي لنص الجهاز", () => {
    const base = { device_model: "جهاز قديم معدل", fault: "شاشة" };
    const patch = repairEditCatalogPatch({
      originalDeviceModel: "iPhone 11",
      currentDeviceModel: "جهاز قديم معدل",
      catalogModelId: null,
    });

    expect(patch).toEqual({ kind: "manual", catalog_model_id: null });
    expect(buildRepairEditBody(base, patch)).toEqual({ ...base, catalog_model_id: null });
  });
});
