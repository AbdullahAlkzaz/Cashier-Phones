import { describe, expect, it } from "vitest";
import {
  applyPhoneModelSuggestion,
  buildNewPhonesPayload,
  buildUsedPhonePayload,
  clearPickedPhoneBrand,
  emptyPhoneDevice,
  emptyPhoneForm,
  imeiScanConflict,
  phoneFormIsDirty,
  serverPhoneFieldErrors,
  validatePhoneForm,
  type PhoneFormValues,
} from "../src/inventory/phoneForm";

const IMEI = "490154203237518";
const IMEI_2 = "356938035643809";
const IMEI_14 = "49015420323751";

function newForm(): PhoneFormValues {
  const values = emptyPhoneForm();
  values.model_name = "iPhone 13";
  values.devices[0] = {
    ...emptyPhoneDevice(),
    imei: IMEI,
    cost_price: "1000.50",
    sale_price: "1200",
  };
  return values;
}

function usedForm(): PhoneFormValues {
  const values = emptyPhoneForm();
  values.model_name = "Samsung A52";
  values.condition = "used";
  values.devices[0] = {
    ...emptyPhoneDevice(),
    imei: IMEI,
    cost_price: "800",
    sale_price: "1000",
  };
  values.min_sale_price = "900";
  values.condition_notes = "خدوش خفيفة";
  return values;
}

describe("new phone payload", () => {
  it("builds items in piasters and drops empty optional fields", () => {
    const values = newForm();
    values.devices.push({
      ...emptyPhoneDevice(),
      imei: IMEI_2,
      imei2: IMEI_14,
      serial: "S123",
      storage: "256GB",
      color: "أسود",
      cost_price: "900",
      sale_price: "1100",
    });

    const result = validatePhoneForm(values, { imageCounts: [0, 0] });
    expect(result.errors).toEqual({ devices: [{}, {}] });
    const parsed = result.parsed!;
    expect(parsed).toBeDefined();
    const payload = buildNewPhonesPayload(parsed);

    expect(payload.model_name).toBe("iPhone 13");
    expect(payload.items).toHaveLength(2);
    expect(payload.items[0]).toEqual({ imei: IMEI, cost_price: 100050, sale_price: 120000 });
    expect(payload.items[0]).not.toHaveProperty("storage");
    expect(payload.items[0]).not.toHaveProperty("color");
    expect(payload.items[1]).toEqual({
      imei: IMEI_2,
      imei2: IMEI_14,
      serial: "S123",
      storage: "256GB",
      color: "أسود",
      cost_price: 90000,
      sale_price: 110000,
    });
  });

  it("normalises Arabic digits before validating and sending", () => {
    const values = newForm();
    values.devices[0]!.imei = "٤٩٠١٥٤٢٠٣٢٣٧٥١٨";
    values.devices[0]!.cost_price = "١٢٠٠٫٥٠";
    values.devices[0]!.sale_price = "١٣٠٠";

    const result = validatePhoneForm(values, { imageCounts: [0] });
    expect(result.errors.devices[0]).toEqual({});
    const payload = buildNewPhonesPayload(result.parsed!);
    expect(payload.items[0]!.imei).toBe(IMEI);
    expect(payload.items[0]!.cost_price).toBe(120050);
    expect(payload.items[0]!.sale_price).toBe(130000);
  });
});

describe("used phone payload", () => {
  it("builds the used body with min price and notes", () => {
    const result = validatePhoneForm(usedForm(), { imageCounts: [1] });
    expect(result.errors).toEqual({ devices: [{}] });
    const payload = buildUsedPhonePayload(result.parsed!);
    expect(payload).toEqual({
      model_name: "Samsung A52",
      imei: IMEI,
      cost_price: 80000,
      sale_price: 100000,
      min_sale_price: 90000,
      condition_notes: "خدوش خفيفة",
    });
    expect(payload).not.toHaveProperty("imei2");
    expect(payload).not.toHaveProperty("serial");
  });

  it("requires notes and at least one image", () => {
    const values = usedForm();
    values.condition_notes = "  ";
    const result = validatePhoneForm(values, { imageCounts: [0] });
    expect(result.parsed).toBeUndefined();
    expect(result.errors.condition_notes).toBe("ملاحظات الحالة مطلوبة");
    expect(result.errors.images).toBe("صورة واحدة على الأقل للهاتف المستعمل");
  });

  it("keeps the minimum price at or below the sale price", () => {
    const values = usedForm();
    values.devices[0]!.sale_price = "950";
    values.min_sale_price = "950";
    expect(validatePhoneForm(values, { imageCounts: [1] }).parsed).toBeDefined();

    values.min_sale_price = "951";
    const result = validatePhoneForm(values, { imageCounts: [1] });
    expect(result.parsed).toBeUndefined();
    expect(result.errors.min_sale_price).toBe("الحد الأدنى للبيع لازم يكون ≤ سعر البيع");
  });
});

describe("IMEI validation", () => {
  it("rejects an IMEI that fails the shared Luhn check", () => {
    const values = newForm();
    values.devices[0]!.imei = "351234567890123";
    const result = validatePhoneForm(values, { imageCounts: [0] });
    expect(result.errors.devices[0]?.imei).toBe("رقم IMEI غير صحيح (14 أو 15 رقم)");
  });

  it("rejects a repeated IMEI anywhere in the same form", () => {
    const values = newForm();
    values.devices.push({
      ...emptyPhoneDevice(),
      imei: IMEI,
      cost_price: "100",
      sale_price: "200",
    });
    const result = validatePhoneForm(values, { imageCounts: [0, 0] });
    expect(result.errors.devices[1]?.imei).toBe("رقم IMEI مكرر في الفورم");
  });

  it("rejects IMEI2 equal to IMEI1 and a repeated IMEI2", () => {
    const values = newForm();
    values.devices[0]!.imei2 = IMEI;
    expect(validatePhoneForm(values, { imageCounts: [0] }).errors.devices[0]?.imei2).toBe(
      "IMEI2 لازم يختلف عن IMEI1",
    );

    values.devices[0]!.imei2 = IMEI_2;
    values.devices.push({
      ...emptyPhoneDevice(),
      imei: IMEI_2,
      cost_price: "100",
      sale_price: "200",
    });
    expect(validatePhoneForm(values, { imageCounts: [0, 0] }).errors.devices[1]?.imei).toBe(
      "رقم IMEI مكرر في الفورم",
    );
  });

  it("requires both prices to be greater than zero", () => {
    const values = newForm();
    values.devices[0]!.cost_price = "0";
    values.devices[0]!.sale_price = "";
    const errors = validatePhoneForm(values, { imageCounts: [0] }).errors.devices[0]!;
    expect(errors.cost_price).toBe("سعر الشراء لازم يكون أكبر من صفر");
    expect(errors.sale_price).toBe("أدخل سعر البيع بصورة صحيحة");
  });
});

describe("scanned IMEI conflicts", () => {
  it("rejects a scanned IMEI that another device already has", () => {
    const values = newForm();
    values.devices.push({ ...emptyPhoneDevice(), imei: IMEI_2 });

    expect(imeiScanConflict(values.devices, { index: 1, field: "imei" }, IMEI)).toBe(
      "رقم IMEI مكرر في الفورم",
    );
    expect(imeiScanConflict(values.devices, { index: 1, field: "imei" }, IMEI_14)).toBeNull();
  });

  it("rejects scanning IMEI2 equal to IMEI1", () => {
    const values = newForm();
    expect(imeiScanConflict(values.devices, { index: 0, field: "imei2" }, IMEI)).toBe(
      "رقم IMEI مكرر في الفورم",
    );
  });

  it("allows replacing the value of the field being scanned", () => {
    const values = newForm();
    expect(imeiScanConflict(values.devices, { index: 0, field: "imei" }, IMEI)).toBeNull();
    expect(imeiScanConflict(values.devices, { index: 0, field: "imei" }, "٤٩٠١٥٤٢٠٣٢٣٧٥١٨")).toBeNull();
  });
});

describe("server errors and dirty state", () => {
  it("maps items.N.* and used-phone paths to form fields", () => {
    const mapped = serverPhoneFieldErrors([
      { path: "items.1.imei", message_ar: "رقم IMEI مسجل من قبل" },
      { path: "imei", message_ar: "رقم IMEI مسجل من قبل" },
      { path: "min_sale_price", message_ar: "الحد الأدنى أعلى من سعر البيع" },
    ]);
    expect(mapped.devices[1]?.imei).toBe("رقم IMEI مسجل من قبل");
    expect(mapped.devices[0]?.imei).toBe("رقم IMEI مسجل من قبل");
    expect(mapped.min_sale_price).toBe("الحد الأدنى أعلى من سعر البيع");
  });

  it("treats typed values and photos as unsaved changes", () => {
    expect(phoneFormIsDirty(emptyPhoneForm(), 0)).toBe(false);
    expect(phoneFormIsDirty(newForm(), 0)).toBe(true);
    expect(phoneFormIsDirty(emptyPhoneForm(), 1)).toBe(true);
  });
});

describe("catalog pick vs manual typing (opening phone)", () => {
  it("stores brand+model from an explicit catalog pick and sends them separately", () => {
    const values = newForm();
    const picked = applyPhoneModelSuggestion(values, {
      label: "Xiaomi 15 Ultra",
      brand: "Xiaomi",
      model: "15 Ultra",
      model_id: 1,
    } as never);
    expect(picked.brand).toBe("Xiaomi");
    expect(picked.model_name).toBe("15 Ultra");

    const result = validatePhoneForm(picked, { imageCounts: [0] });
    const payload = buildNewPhonesPayload(result.parsed!);
    expect(payload.brand).toBe("Xiaomi");
    expect(payload.model_name).toBe("15 Ultra");
  });

  it("manual typing after a pick clears brand so body stays legacy-compatible", () => {
    const picked = applyPhoneModelSuggestion(newForm(), {
      label: "Xiaomi 15 Ultra",
      brand: "Xiaomi",
      model: "15 Ultra",
    });
    const typed = clearPickedPhoneBrand({ ...picked, model_name: "Xiaomi 15 Ultra Special" });
    expect(typed.brand).toBe("");
    expect(typed.model_name).toBe("Xiaomi 15 Ultra Special");

    const result = validatePhoneForm(typed, { imageCounts: [0] });
    const payload = buildNewPhonesPayload(result.parsed!);
    expect(payload).not.toHaveProperty("brand");
    expect(payload.model_name).toBe("Xiaomi 15 Ultra Special");
  });

  it("builds used payload with brand only when picked", () => {
    const picked = applyPhoneModelSuggestion(usedForm(), {
      label: "Samsung A52",
      brand: "Samsung",
      model: "A52",
    });
    const payload = buildUsedPhonePayload(validatePhoneForm(picked, { imageCounts: [1] }).parsed!);
    expect(payload.brand).toBe("Samsung");
    expect(payload.model_name).toBe("A52");

    const manual = { ...usedForm(), brand: "", model_name: "Samsung A52" };
    const legacy = buildUsedPhonePayload(validatePhoneForm(manual, { imageCounts: [1] }).parsed!);
    expect(legacy).not.toHaveProperty("brand");
  });
});
