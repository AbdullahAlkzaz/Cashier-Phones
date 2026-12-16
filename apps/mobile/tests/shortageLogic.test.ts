import { describe, expect, it } from "vitest";
import {
  buildWhatsAppShortageText,
  clearShortageSelection,
  emptyShortageSelection,
  groupSelectedBySupplier,
  selectedShortageCount,
  setShortageQty,
  shortageExportItems,
  shortageSummaryCounts,
  toggleShortagePage,
  toggleShortageRow,
} from "../src/inventory/shortageLogic";

const rows = [
  { product_id: 1, name: "جراب آيفون", suggested_qty: 3, last_supplier_id: 10, last_supplier_name: "مورد أحمد" },
  { product_id: 2, name: "شاحن تايب سي", suggested_qty: 5, last_supplier_id: null, last_supplier_name: null },
  { product_id: 3, name: "سماعة", suggested_qty: 2, last_supplier_id: 10, last_supplier_name: "مورد أحمد" },
];

describe("shortage selection", () => {
  it("keeps selection across filter/page changes (state is independent)", () => {
    let s = emptyShortageSelection();
    s = toggleShortageRow(s, rows[0]!, true);
    // simulate filter change by toggling a different page's rows; previous selection remains
    s = toggleShortagePage(s, [rows[2]!], true);
    expect(selectedShortageCount(s)).toBe(2);
    expect(s.selected[1]?.name).toBe("جراب آيفون");
    expect(s.selected[3]?.name).toBe("سماعة");

    // changing filter/page should not remove existing selections; unselecting on another page works
    s = toggleShortageRow(s, rows[0]!, false);
    expect(selectedShortageCount(s)).toBe(1);
    expect(s.selected[3]).toBeTruthy();
  });

  it("updates requested qty and clamps to >= 1", () => {
    let s = toggleShortageRow(emptyShortageSelection(), rows[0]!, true);
    s = setShortageQty(s, rows[0]!, 9);
    expect(s.selected[1]!.qty_requested).toBe(9);
    s = setShortageQty(s, rows[0]!, 0);
    expect(s.selected[1]!.qty_requested).toBe(1);
  });

  it("clears selection", () => {
    let s = toggleShortagePage(emptyShortageSelection(), rows, true);
    s = clearShortageSelection();
    expect(selectedShortageCount(s)).toBe(0);
  });
});

describe("groupSelectedBySupplier", () => {
  it("groups by supplier and puts بدون مورد last", () => {
    let s = emptyShortageSelection();
    s = toggleShortageRow(s, rows[1]!, true); // no supplier
    s = toggleShortageRow(s, rows[0]!, true); // supplier 10
    s = toggleShortageRow(s, rows[2]!, true); // supplier 10
    const groups = groupSelectedBySupplier(s);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.label).toBe("مورد أحمد");
    expect(groups[0]!.items).toHaveLength(2);
    expect(groups[1]!.label).toBe("بدون مورد");
    expect(groups[1]!.items[0]!.name).toBe("شاحن تايب سي");
  });
});

describe("buildWhatsAppShortageText", () => {
  it("builds grouped Arabic text with shop name and quantities", () => {
    let s = emptyShortageSelection();
    s = toggleShortageRow(s, rows[0]!, true);
    s = setShortageQty(s, rows[0]!, 4);
    s = toggleShortageRow(s, rows[1]!, true);
    const text = buildWhatsAppShortageText({ shopName: "محل النور", selection: s, maxChars: 3500 });
    expect(text).toContain("نواقص محل النور");
    expect(text).toContain("المورد: مورد أحمد");
    expect(text).toContain("- جراب آيفون × 4");
    expect(text).toContain("المورد: بدون مورد");
    expect(text).toContain("- شاحن تايب سي × 5");
    // supplier group comes before no-supplier group
    expect(text.indexOf("مورد أحمد")).toBeLessThan(text.indexOf("بدون مورد"));
  });

  it("truncates very long text", () => {
    let s = emptyShortageSelection();
    for (let i = 0; i < 200; i++) {
      s = toggleShortageRow(s, { product_id: i + 1, name: `صنف طويل جدا رقم ${i + 1}`, suggested_qty: 1, last_supplier_id: 1, last_supplier_name: "مورد" }, true);
    }
    const text = buildWhatsAppShortageText({ selection: s, maxChars: 200 });
    expect(text.length).toBeLessThanOrEqual(200);
    expect(text).toContain("تم اختصار القائمة");
  });
});

describe("shortageSummaryCounts", () => {
  it("normalizes counts and total", () => {
    expect(shortageSummaryCounts({ out_count: 2, low_count: 5 })).toEqual({ out: 2, low: 5, total: 7 });
    expect(shortageSummaryCounts(null)).toEqual({ out: 0, low: 0, total: 0 });
  });
});

describe("shortageExportItems", () => {
  it("maps selection to export payload items (includes supplier when known)", () => {
    let s = emptyShortageSelection();
    s = toggleShortageRow(s, rows[0]!, true);
    s = setShortageQty(s, rows[0]!, 7);
    expect(shortageExportItems(s)).toEqual([{ product_id: 1, qty_requested: 7, supplier_id: 10 }]);
  });
});
