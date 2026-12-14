import { describe, expect, it } from "vitest";
import { buildProductPatch, productFormValues, validateProductForm } from "../src/inventory/productForm";

const orig = {
  id: 1,
  name: "كفر",
  type: "accessory",
  sku: "S1",
  barcode: "٦٢٢٣١٢",
  category_id: null,
  cost_price: 0,
  sale_price: 100,
  min_qty: 0,
};
const options = { editing: true, canViewCost: false };

describe("barcode in the product form", () => {
  it("normalizes Arabic digits before saving", () => {
    const values = { ...productFormValues(orig), barcode: "٦٢٢٣١٢٣" };
    expect(validateProductForm(values, options).parsed?.barcode).toBe("6223123");
  });

  it("rewrites a legacy Arabic-digit barcode on save", () => {
    const parsed = validateProductForm(productFormValues(orig), options).parsed!;
    expect(buildProductPatch(parsed, orig, false).barcode).toBe("622312");
  });

  it("does not resend an unchanged Western-digit barcode", () => {
    const latin = { ...orig, barcode: "622312" };
    const parsed = validateProductForm(productFormValues(latin), options).parsed!;
    expect("barcode" in buildProductPatch(parsed, latin, false)).toBe(false);
  });

  it("clears the barcode when the field is emptied", () => {
    const values = { ...productFormValues(orig), barcode: "" };
    const parsed = validateProductForm(values, options).parsed!;
    expect(buildProductPatch(parsed, orig, false).barcode).toBeNull();
  });
});
