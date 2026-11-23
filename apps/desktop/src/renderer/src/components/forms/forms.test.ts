import { describe, expect, it } from "vitest";
import { serverErrorsToFormErrors } from "./serverErrors";
import { validateForm } from "./useFormValidation";
import { supplierCreateSchema } from "@cashier/shared";
import { ApiRequestError } from "../../lib/api";

describe("validateForm (forms — stage 1)", () => {
  const specs = [{ id: "name", label: "اسم المورد" }];

  it("maps Zod issues to {fieldId,label,message}", () => {
    const errs = validateForm(specs, supplierCreateSchema, {}, []);
    expect(errs.length).toBeGreaterThan(0);
    expect(errs[0]!.fieldId).toBe("name");
    expect(errs[0]!.label).toBe("اسم المورد");
    expect(typeof errs[0]!.message).toBe("string");
  });

  it("orders local errors by specs order (e.g., missing items)", () => {
    const errs = validateForm(
      [
        { id: "a", label: "أول" },
        { id: "b", label: "ثاني" },
      ],
      null,
      {},
      [
        { fieldId: "b", label: "ثاني", message: "خطأ ب" },
        { fieldId: "a", label: "أول", message: "خطأ أ" },
      ],
    );
    expect(errs.map((e) => e.fieldId)).toEqual(["a", "b"]);
  });

  it("returns [] when everything is valid", () => {
    expect(validateForm(specs, supplierCreateSchema, { name: "مورد" }, [])).toEqual([]);
  });
});

describe("serverErrorsToFormErrors", () => {
  const specs = [
    { id: "items.0.part_no", label: "رقم قطعة", path: "items.0.part_no" },
    { id: "date", label: "تاريخ الفاتورة", path: "date" },
  ];
  it("maps server fields to FormErrors by path", () => {
    const err = new ApiRequestError(400, "VALIDATION", "m", undefined, [
      { path: "date", message_ar: "مطلوب" },
      { path: "items.0.part_no", message_ar: "رقم قطعة غير صحيح" },
    ]);
    expect(serverErrorsToFormErrors(err, specs)).toEqual([
      { fieldId: "date", label: "تاريخ الفاتورة", message: "مطلوب" },
      { fieldId: "items.0.part_no", label: "رقم قطعة", message: "رقم قطعة غير صحيح" },
    ]);
  });
  it("falls back to the path when no spec matches", () => {
    const err = new ApiRequestError(400, "VALIDATION", "m", undefined, [{ path: "x.y", message_ar: "m" }]);
    expect(serverErrorsToFormErrors(err, specs)).toEqual([{ fieldId: "x.y", label: "x.y", message: "m" }]);
  });
});
