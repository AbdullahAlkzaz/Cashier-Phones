import { describe, expect, it } from "vitest";
import { normalizeSupplierOptions } from "./supplierList";

describe("normalizeSupplierOptions", () => {
  it("accepts plain array response shape", () => {
    expect(
      normalizeSupplierOptions([
        { id: 1, name: "مورد أ" },
        { id: 2, name: "  مورد ب  " },
        { id: 0, name: "bad" },
      ]),
    ).toEqual([
      { id: 1, name: "مورد أ" },
      { id: 2, name: "مورد ب" },
    ]);
  });

  it("accepts {items: []} response shape", () => {
    expect(normalizeSupplierOptions({ items: [{ id: 3, name: "مورد ج" }] })).toEqual([
      { id: 3, name: "مورد ج" },
    ]);
    expect(normalizeSupplierOptions({})).toEqual([]);
  });
});
