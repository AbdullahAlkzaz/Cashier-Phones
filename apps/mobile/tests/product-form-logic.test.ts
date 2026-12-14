import { describe, expect, it } from "vitest";
import {
  buildProductCreateBody,
  buildProductPatch,
  hasProductPatch,
  productFormValues,
  serverFieldErrors,
  validateProductForm,
  type ProductFormOriginal,
  type ProductFormValues,
} from "../src/inventory/productForm";
import { findSingleBarcodeMatch } from "../src/inventory/scanSearch";

const original: ProductFormOriginal = {
  id: 7,
  name: "شاحن",
  type: "accessory",
  sku: "SKU-1",
  barcode: "6221031234567",
  category_id: 2,
  cost_price: 1000,
  sale_price: 1500,
  min_qty: 3,
};

function valuesFrom(overrides: Partial<ProductFormValues> = {}): ProductFormValues {
  return { ...productFormValues(original), ...overrides };
}

describe("validateProductForm", () => {
  it("requires a name and reports it on the field", () => {
    const result = validateProductForm(valuesFrom({ name: "   " }), {
      editing: false,
      canViewCost: true,
    });
    expect(result.parsed).toBeUndefined();
    expect(result.errors.name).toBe("اسم المنتج مطلوب");
  });

  it("accepts Arabic-Indic digits and separators for money", () => {
    const result = validateProductForm(
      valuesFrom({ cost_price: "١٢٫٥٠", sale_price: "٢٠", opening_qty: "٤" }),
      { editing: false, canViewCost: true },
    );
    expect(result.errors).toEqual({});
    expect(result.parsed?.costPrice).toBe(1250);
    expect(result.parsed?.salePrice).toBe(2000);
    expect(result.parsed?.openingQty).toBe(4);
  });

  it("rejects invalid prices and negative or fractional quantities", () => {
    const result = validateProductForm(
      valuesFrom({ cost_price: "abc", sale_price: "", opening_qty: "-1", min_qty: "2.5" }),
      { editing: false, canViewCost: true },
    );
    expect(Object.keys(result.errors).sort()).toEqual(
      ["cost_price", "min_qty", "opening_qty", "sale_price"].sort(),
    );
  });

  it("ignores the hidden cost and the create-only opening quantity when editing", () => {
    const result = validateProductForm(
      valuesFrom({ cost_price: "not money", opening_qty: "not a number" }),
      { editing: true, canViewCost: false },
    );
    expect(result.errors).toEqual({});
    expect(result.parsed?.costPrice).toBe(0);
    expect(result.parsed?.openingQty).toBe(0);
  });

  it("rejects an unknown category id", () => {
    const result = validateProductForm(valuesFrom({ category_id: "abc" }), {
      editing: false,
      canViewCost: true,
    });
    expect(result.errors.category_id).toBe("اختر تصنيفًا صحيحًا");
  });
});

describe("buildProductCreateBody", () => {
  it("sends the opening quantity and omits empty optional text", () => {
    const parsed = validateProductForm(valuesFrom({ sku: "", barcode: "", opening_qty: "6" }), {
      editing: false,
      canViewCost: true,
    }).parsed!;
    expect(buildProductCreateBody(parsed)).toEqual({
      name: "شاحن",
      type: "accessory",
      category_id: 2,
      cost_price: 1000,
      sale_price: 1500,
      opening_qty: 6,
      min_qty: 3,
    });
  });
});

describe("buildProductPatch", () => {
  it("returns an empty patch when nothing changed", () => {
    const parsed = validateProductForm(valuesFrom(), { editing: true, canViewCost: true }).parsed!;
    const patch = buildProductPatch(parsed, original, true);
    expect(patch).toEqual({});
    expect(hasProductPatch(patch)).toBe(false);
  });

  it("sends only the fields that changed", () => {
    const parsed = validateProductForm(
      valuesFrom({ name: "شاحن سريع", sale_price: "16", min_qty: "3" }),
      { editing: true, canViewCost: true },
    ).parsed!;
    expect(buildProductPatch(parsed, original, true)).toEqual({
      name: "شاحن سريع",
      sale_price: 1600,
    });
  });

  it("includes a price only when its piaster value changed", () => {
    const same = validateProductForm(valuesFrom({ sale_price: "15.00" }), {
      editing: true,
      canViewCost: true,
    }).parsed!;
    expect(buildProductPatch(same, original, true)).toEqual({});

    const changed = validateProductForm(valuesFrom({ sale_price: "15.01" }), {
      editing: true,
      canViewCost: true,
    }).parsed!;
    expect(buildProductPatch(changed, original, true)).toEqual({ sale_price: 1501 });
  });

  it("never sends cost_price without view.cost", () => {
    const hidden = validateProductForm(valuesFrom({ cost_price: "99" }), {
      editing: true,
      canViewCost: false,
    }).parsed!;
    expect(buildProductPatch(hidden, original, false)).not.toHaveProperty("cost_price");

    const visible = validateProductForm(valuesFrom({ cost_price: "99" }), {
      editing: true,
      canViewCost: true,
    }).parsed!;
    expect(buildProductPatch(visible, original, true)).toEqual({ cost_price: 9900 });
  });

  it("clears a category by sending null", () => {
    const parsed = validateProductForm(valuesFrom({ category_id: "" }), {
      editing: true,
      canViewCost: true,
    }).parsed!;
    expect(buildProductPatch(parsed, original, true)).toEqual({ category_id: null });
  });
});

describe("serverFieldErrors", () => {
  it("maps known server fields and ignores unknown ones", () => {
    expect(
      serverFieldErrors([
        { path: "name", message_ar: "اسم المنتج مطلوب" },
        { path: "sale_price", message_ar: "سعر غير صحيح" },
        { path: "unknown", message_ar: "؟" },
      ]),
    ).toEqual({ name: "اسم المنتج مطلوب", sale_price: "سعر غير صحيح" });
  });
});

describe("findSingleBarcodeMatch", () => {
  const withCode: { id: number; barcode?: string | null } = { id: 1, barcode: "6221031234567" };
  const noBarcode: { id: number; barcode?: string | null } = { id: 2, barcode: null };
  const missing: { id: number; barcode?: string | null } = { id: 3 };
  const duplicate: { id: number; barcode?: string | null } = { id: 4, barcode: "6221031234567" };

  it("returns the one exact match and trims the code", () => {
    expect(findSingleBarcodeMatch([withCode, noBarcode, missing], " 6221031234567 ")?.id).toBe(1);
    expect(findSingleBarcodeMatch([withCode, noBarcode, missing], "٦٢٢١٠٣١٢٣٤٥٦٧")?.id).toBe(1);
  });

  it("refuses duplicates, missing barcodes, empty codes and partial matches", () => {
    expect(findSingleBarcodeMatch([withCode, noBarcode, missing, duplicate], "6221031234567")).toBeNull();
    expect(findSingleBarcodeMatch([noBarcode, missing], "6221031234567")).toBeNull();
    expect(findSingleBarcodeMatch([withCode, noBarcode, missing], "")).toBeNull();
    expect(findSingleBarcodeMatch([withCode], "622103123456")).toBeNull();
  });
});
