import { describe, expect, it } from "vitest";
import {
  assignSupplierToReview,
  buildReviewExportItems,
  buildReviewWhatsAppText,
  daysSinceOrdered,
  groupReviewBySupplier,
  itemsWithoutSupplier,
  normalizeShortageSupplierOptions,
  supplierConflicts,
  type ShortageReviewItem,
} from "../src/inventory/shortageLogic";

const suppliers = new Map<number, string>([
  [10, "مورد أ"],
  [20, "مورد ب"],
]);

function item(p: Partial<ShortageReviewItem> & Pick<ShortageReviewItem, "product_id" | "name">): ShortageReviewItem {
  return {
    qty_requested: 2,
    supplier_id: null,
    last_supplier_id: null,
    last_supplier_name: null,
    shortage_item_id: null,
    saved_status: null,
    ...p,
  };
}

describe("shortage review pure logic", () => {
  it("normalizes shortage supplier endpoint shapes", () => {
    expect(normalizeShortageSupplierOptions([{ id: 1, name: "مورد" }, { id: "x", name: "bad" }])).toEqual([{ id: 1, name: "مورد" }]);
    expect(normalizeShortageSupplierOptions({ items: [{ id: 2, name: "ب" }] })).toEqual([{ id: 2, name: "ب" }]);
  });

  it("groups review items by supplier and counts them", () => {
    const groups = groupReviewBySupplier([
      item({ product_id: 1, name: "سماعة", supplier_id: 10 }),
      item({ product_id: 2, name: "جراب", supplier_id: 10 }),
      item({ product_id: 3, name: "كابل", supplier_id: null }),
    ], suppliers);
    expect(groups).toEqual([
      { key: "10", supplier_id: 10, label: "مورد أ", count: 2 },
      { key: "__none__", supplier_id: null, label: "بدون مورد", count: 1 },
    ]);
  });

  it("detects conflicts only when chosen supplier differs from last/saved supplier", () => {
    const items = [
      item({ product_id: 1, name: "سماعة", supplier_id: 20, last_supplier_id: 10, last_supplier_name: "مورد أ" }),
      item({ product_id: 2, name: "جراب", supplier_id: 10, last_supplier_id: 10, last_supplier_name: "مورد أ" }),
      item({ product_id: 3, name: "كابل", supplier_id: 20, last_supplier_id: null }),
    ];
    expect(supplierConflicts(items).map((i) => i.product_id)).toEqual([1]);
    expect(itemsWithoutSupplier([item({ product_id: 4, name: "x", supplier_id: null })])).toBe(1);
  });

  it("assigns supplier to all or only missing", () => {
    const base = [
      item({ product_id: 1, name: "أ", supplier_id: 10 }),
      item({ product_id: 2, name: "ب", supplier_id: null }),
    ];
    expect(assignSupplierToReview(base, 20, "all").map((i) => i.supplier_id)).toEqual([20, 20]);
    expect(assignSupplierToReview(base, 20, "missing_only").map((i) => i.supplier_id)).toEqual([10, 20]);
  });

  it("builds export body using review supplier choice (omits supplier_id for none)", () => {
    expect(buildReviewExportItems([
      item({ product_id: 1, name: "أ", qty_requested: 3, supplier_id: 10 }),
      item({ product_id: 2, name: "ب", qty_requested: 0, supplier_id: null }),
    ])).toEqual([
      { product_id: 1, qty_requested: 3, supplier_id: 10 },
      { product_id: 2, qty_requested: 1 },
    ]);
  });

  it("builds whatsapp text and days-since helper", () => {
    const text = buildReviewWhatsAppText({ shopName: "المحل", items: [item({ product_id: 1, name: "سماعة", qty_requested: 2, supplier_id: 10 })], supplierNameById: suppliers });
    expect(text).toContain("نواقص المحل");
    expect(text).toContain("المورد: مورد أ");
    expect(text).toContain("- سماعة × 2");
    expect(daysSinceOrdered("2026-05-08T00:00:00.000Z", Date.parse("2026-05-10T00:00:00.000Z"))).toBe(2);
    expect(daysSinceOrdered(null)).toBeNull();
  });
});
