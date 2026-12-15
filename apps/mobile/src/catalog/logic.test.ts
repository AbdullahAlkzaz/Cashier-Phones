import { describe, expect, it } from "vitest";
import {
  applyCatalogPick,
  applyCatalogTextInput,
  buildCatalogSearchPath,
  buildRepairEditBody,
  canSearchCatalog,
  CATALOG_LIMIT,
  mapCatalogSuggestions,
  normalizeCatalogQuery,
  repairEditDevicePatch,
  shouldApplyCatalogResponse,
  suggestionBrandModel,
} from "./logic";

describe("device catalog helpers (shared)", () => {
  it("يبني الاستعلام مع تطبيع الأرقام العربية وحد أقصى للطول", () => {
    expect(normalizeCatalogQuery("  ايفون ١٥  ")).toBe("ايفون 15");
    expect(normalizeCatalogQuery("A".repeat(200))).toHaveLength(120);
    expect(canSearchCatalog(" a ")).toBe(false);
    expect(canSearchCatalog(" ab ")).toBe(true);
    expect(buildCatalogSearchPath(" ١٥ ", 8)).toBe("/device-catalog/search?q=15&limit=8");
    expect(buildCatalogSearchPath("a")).toBeNull();
    expect(buildCatalogSearchPath("iphone", 999)).toBe("/device-catalog/search?q=iphone&limit=20");
  });

  it("يحوّل رد الكتالوج لاقتراحات ويتجاهل الصفوف التالفة/الناقصة ويحد العدد", () => {
    const payload = {
      items: [
        { model_id: 7, brand: "Apple", model: "iPhone 15 Pro", device_type: "phone", release_year: 2023, label: "Apple iPhone 15 Pro" },
        { model_id: "x", label: "bad" },
        { model_id: 8, label: "" },
        null,
        { model_id: 9, label: "  Samsung A15  " },
        { model_id: 10, label: "Xiaomi 14" },
      ],
    };
    expect(mapCatalogSuggestions(payload, 2)).toEqual([
      { model_id: 7, label: "Apple iPhone 15 Pro", brand: "Apple", model: "iPhone 15 Pro" },
      { model_id: 9, label: "Samsung A15" },
    ]);
    expect(mapCatalogSuggestions({ items: "nope" }, CATALOG_LIMIT)).toEqual([]);
    expect(mapCatalogSuggestions(null)).toEqual([]);
  });

  it("اختيار الاقتراح يملأ القيمة ويحفظ المعرف، وتعديل النص بعده يمسحه", () => {
    const picked = applyCatalogPick({ model_id: 7, label: "Apple iPhone 15 Pro" });
    expect(picked).toEqual({ value: "Apple iPhone 15 Pro", catalog_model_id: 7, selectedLabel: "Apple iPhone 15 Pro" });

    const edited = applyCatalogTextInput("Apple iPhone 15 Pro Max", picked);
    expect(edited.catalog_model_id).toBeNull();
    expect(edited.selectedLabel).toBeNull();
    expect(edited.value).toBe("Apple iPhone 15 Pro Max");

    const same = applyCatalogTextInput("Apple iPhone 15 Pro", picked);
    expect(same.catalog_model_id).toBe(7);
    expect(same.selectedLabel).toBe("Apple iPhone 15 Pro");
  });

  it("يتجاهل الرد المتأخر عندما يتغير الاستعلام أو رقم الطلب", () => {
    expect(shouldApplyCatalogResponse(2, 2, "ايفون", "ايفون")).toBe(true);
    expect(shouldApplyCatalogResponse(1, 2, "ايفون", "ايفون")).toBe(false);
    expect(shouldApplyCatalogResponse(2, 2, "ايفون", "سامسونج")).toBe(false);
    expect(shouldApplyCatalogResponse(2, 2, " ١٥ ", "15")).toBe(true);
  });

  it("جسم تعديل الصيانة: لا يرسل catalog_model_id إذا الجهاز لم يتغير", () => {
    const base = { device_model: "iPhone 11", fault: "شاشة" };
    const patch = repairEditDevicePatch({
      originalDeviceModel: "iPhone 11",
      currentDeviceModel: "iPhone 11",
      catalogModelId: null,
      selectedLabel: null,
    });
    expect(patch.kind).toBe("unchanged");
    expect(buildRepairEditBody(base, patch)).toEqual(base);
    expect("catalog_model_id" in (buildRepairEditBody(base, patch) as object)).toBe(false);
  });

  it("جسم تعديل الصيانة: يرسل catalog_model_id عند اختيار اقتراح", () => {
    const base = { device_model: "Apple iPhone 15 Pro", fault: "شاشة" };
    const patch = repairEditDevicePatch({
      originalDeviceModel: "iPhone 11",
      currentDeviceModel: "Apple iPhone 15 Pro",
      catalogModelId: 7,
      selectedLabel: "Apple iPhone 15 Pro",
    });
    expect(patch).toEqual({ kind: "picked", catalog_model_id: 7 });
    expect(buildRepairEditBody(base, patch)).toEqual({ ...base, catalog_model_id: 7 });
  });

  it("جسم تعديل الصيانة: يمسح الرابط عند كتابة يدوية جديدة (يرسل null) لكن فقط إذا تغيّر الجهاز", () => {
    const base = { device_model: "جهاز يدوي", fault: "شاشة" };
    const patch = repairEditDevicePatch({
      originalDeviceModel: "iPhone 11",
      currentDeviceModel: "جهاز يدوي",
      catalogModelId: null,
      selectedLabel: null,
    });
    expect(patch).toEqual({ kind: "manual", catalog_model_id: null });
    expect(buildRepairEditBody(base, patch)).toEqual({ ...base, catalog_model_id: null });
  });

  it("سطر هاتف شراء: الاقتراح يملأ brand وmodel منفصلين (ليس label)", () => {
    expect(suggestionBrandModel({ model_id: 7, label: "Apple iPhone 15 Pro", brand: "Apple", model: "iPhone 15 Pro" })).toEqual({
      brand: "Apple",
      model: "iPhone 15 Pro",
    });
    // fallback when brand/model missing
    expect(suggestionBrandModel({ model_id: 8, label: "Samsung A15" })).toEqual({
      brand: "Samsung",
      model: "A15",
    });
  });
});
