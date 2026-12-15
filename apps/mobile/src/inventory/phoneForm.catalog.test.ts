import { describe, expect, it } from "vitest";
import { applyCatalogPick, applyCatalogTextInput } from "../catalog/logic";
import {
  applyPhoneModelSuggestion,
  buildNewPhonesPayload,
  buildUsedPhonePayload,
  emptyPhoneForm,
  validatePhoneForm,
} from "./phoneForm";

describe("phone form + catalog (pure)", () => {
  it("اختيار صريح من الاقتراح يخزن الماركة والموديل منفصلين (مش الـ label)", () => {
    const typed = { ...emptyPhoneForm(), model_name: "اسم كتبته بإيدي" };
    const picked = applyCatalogPick({ model_id: 7, label: "Apple iPhone 15 Pro", brand: "Apple", model: "iPhone 15 Pro" });
    const next = applyPhoneModelSuggestion(typed, { label: picked.value, brand: "Apple", model: "iPhone 15 Pro" });
    expect(next.brand).toBe("Apple");
    expect(next.model_name).toBe("iPhone 15 Pro");
    // other fields unchanged
    expect(next.condition).toBe("new");
    expect(next.devices).toEqual(typed.devices);
  });

  it("الكتابة اليدوية لا تتأثر برد متأخر: تغيير النص يلغي الاختيار ولا يفرض قيمة", () => {
    const picked = applyCatalogPick({ model_id: 7, label: "Apple iPhone 15 Pro" });
    const afterManual = applyCatalogTextInput("Samsung A15", {
      value: picked.value,
      catalog_model_id: picked.catalog_model_id,
      selectedLabel: picked.selectedLabel,
    });
    // manual text stays exactly as typed (normalized digits only)
    expect(afterManual.value).toBe("Samsung A15");
    expect(afterManual.catalog_model_id).toBeNull();
    expect(afterManual.selectedLabel).toBeNull();
  });

  it("بناء جسم الهاتف لا يتغير (لا حقول كتالوج جديدة)", () => {
    const base = {
      ...emptyPhoneForm(),
      model_name: "Apple iPhone 15 Pro",
      condition: "new" as const,
      devices: [
        {
          imei: "490154203237518",
          imei2: "",
          serial: "",
          storage: "",
          color: "",
          cost_price: "1000",
          sale_price: "1200",
        },
      ],
    };
    const parsed = validatePhoneForm(base, { imageCounts: [0] }).parsed;
    expect(parsed).toBeTruthy();
    const body = buildNewPhonesPayload(parsed!);
    expect(body).toEqual({
      model_name: "Apple iPhone 15 Pro",
      items: [{ imei: "490154203237518", cost_price: 100000, sale_price: 120000 }],
    });
    expect("catalog_model_id" in (body as unknown as Record<string, unknown>)).toBe(false);

    const used = validatePhoneForm(
      { ...base, condition: "used", min_sale_price: "900", condition_notes: "خدش" },
      { imageCounts: [1] },
    ).parsed!;
    const usedBody = buildUsedPhonePayload(used);
    expect(usedBody.model_name).toBe("Apple iPhone 15 Pro");
    expect("catalog_model_id" in (usedBody as unknown as Record<string, unknown>)).toBe(false);
  });
});
