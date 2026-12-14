import { describe, expect, it } from "vitest";
import {
  buildChartGeometry,
  buildPricePoints,
  CHART_LABEL_WIDTH,
  filterPoints,
  formatProfileDate,
  formatProfileDateTime,
  formatProfileMoney,
  lastPurchaseLabel,
  marginPercent,
  marginPiasters,
  monthSales,
  movementDocLabel,
  priceChangeKind,
  priceChangeText,
  priceSummary,
  productTypeLabel,
  purchaseComparison,
  purchaseRowsWithDiff,
  signedQty,
  stockBadge,
  visibleProfileTabs,
  type PricePoint,
} from "../src/inventory/profileLogic";

describe("product profile logic", () => {
  it("hides purchases/prices cost tab when cost is not allowed", () => {
    expect(visibleProfileTabs(false).map((t) => t.key)).toEqual(["movements", "sales", "prices"]);
    expect(visibleProfileTabs(true).map((t) => t.key)).toEqual(["movements", "sales", "purchases", "prices"]);
  });

  it("labels both product types the database allows", () => {
    expect(productTypeLabel("accessory")).toBe("إكسسوار");
    expect(productTypeLabel("spare_part")).toBe("قطعة غيار");
  });

  it("computes the stock badge from balance and min qty", () => {
    expect(stockBadge(0, 2)).toEqual({ label: "نفد", tone: "out" });
    expect(stockBadge(2, 2)).toEqual({ label: "منخفض", tone: "low" });
    expect(stockBadge(5, 2)).toEqual({ label: "متوفر", tone: "available" });
  });

  it("formats signed quantity for both text directions", () => {
    expect(signedQty(3)).toBe("\u200E+3");
    expect(signedQty(-1)).toBe("\u200E-1");
    expect(signedQty(0)).toBe("\u200E0");
  });

  it("formats money without .00 and Arabic Cairo dates", () => {
    expect(formatProfileMoney(150000)).toBe("1,500\u00a0ج.م");
    expect(formatProfileMoney(123456)).toBe("1,234.56\u00a0ج.م");
    expect(formatProfileMoney(null)).toBe("—");
    expect(formatProfileDate("2026-12-10")).toBe("10 ديسمبر 2026");
    expect(formatProfileDateTime("2026-12-10T12:00:00Z")).toBe("10 ديسمبر · 2:00 م");
  });

  it("formats movement document labels", () => {
    expect(movementDocLabel({ reason: "sale", invoice_number: 10 })).toBe("بيع #10");
    expect(movementDocLabel({ reason: "purchase_return", invoice_number: 7 })).toBe("مرتجع شراء #7");
  });

  it("computes margin and month sales from live rows", () => {
    expect(marginPiasters({ sale_price: 1500, cost_price: 1000 })).toBe(500);
    expect(marginPercent({ sale_price: 2000, cost_price: 1500 })).toBe(25);
    const now = Date.parse("2026-12-10T00:00:00Z");
    expect(
      monthSales(
        [
          { id: 1, number: 1, invoice_date: "2026-12-01", status: "posted", qty: 2, unit_price: 100 },
          { id: 2, number: 2, invoice_date: "2026-11-01", status: "posted", qty: 9, unit_price: 100 },
          { id: 3, number: 3, invoice_date: "2026-12-02", status: "void", qty: 5, unit_price: 100 },
        ],
        now,
      ),
    ).toEqual({ qty: 2, revenue: 200 });
  });

  it("builds and summarizes price points without cost when hidden", () => {
    const points = buildPricePoints({
      purchases: [{ id: 1, number: 1, invoice_date: "2026-12-01", status: "posted", qty: 1, unit_cost: 90, supplier_name: "س" }],
      sales: [{ id: 1, number: 2, invoice_date: "2026-12-02", status: "posted", qty: 1, unit_price: 120 }],
      price_changes: [{ id: 1, at: "2026-12-03T00:00:00Z", action: "product.price_update", before: { sale_price: 110 }, after: { sale_price: 130 } }],
      canViewCost: false,
    });
    expect(points.some((p) => p.kind === "cost")).toBe(false);
    expect(priceSummary(points)).toEqual({ highest: 130, lowest: 120, latest: 130 });
    expect(filterPoints(points, "all")).toHaveLength(2);
  });

  it("picks last non-void purchase", () => {
    expect(lastPurchaseLabel([
      { id: 1, number: 1, invoice_date: "2026-12-01", status: "posted", qty: 1, unit_cost: 50, supplier_name: "أ" },
      { id: 2, number: 2, invoice_date: "2026-12-02", status: "void", qty: 1, unit_cost: 70, supplier_name: "ب" },
    ])).toEqual({ name: "أ", unitCost: 50 });
  });

  it("compares each purchase with the previous live purchase", () => {
    const rows = purchaseRowsWithDiff([
      { id: 1, number: 1, invoice_date: "2026-12-01", status: "posted", qty: 1, unit_cost: 100, supplier_name: "أ" },
      { id: 2, number: 2, invoice_date: "2026-12-02", status: "posted", qty: 1, unit_cost: 120, supplier_name: "أ" },
      { id: 3, number: 3, invoice_date: "2026-12-03", status: "void", qty: 1, unit_cost: 130, supplier_name: "أ" },
    ]);
    expect(rows.map((row) => row.id)).toEqual([3, 2, 1]);
    expect(rows.map((row) => row.diff)).toEqual([null, 20, null]);
    expect(purchaseComparison(20)).toMatchObject({ tone: "up" });
    expect(purchaseComparison(20).text).toContain("▲");
    expect(purchaseComparison(-20).text).toContain("▼");
    expect(purchaseComparison(0).text).toBe("بدون تغيير");
    expect(purchaseComparison(null).text).toBe("—");
  });

  it("formats price change rows", () => {
    expect(priceChangeKind("product.price_set")).toBe("تسعير أولي");
    expect(priceChangeKind("product.price_update")).toBe("تعديل");
    expect(priceChangeText(10000, 12000)).toContain("←");
    expect(priceChangeText(10000, 10000)).toBe(formatProfileMoney(10000));
    expect(priceChangeText(null, 10000)).toBe(formatProfileMoney(10000));
  });

  it("builds a time-proportional chart from zero with non-overlapping labels", () => {
    const points: PricePoint[] = [
      { at: "2026-12-01T00:00:00Z", value: 10000, kind: "listed" },
      { at: "2026-12-02T00:00:00Z", value: 12000, kind: "cost" },
      { at: "2026-12-03T00:00:00Z", value: 15000, kind: "actual" },
      { at: "2026-12-04T00:00:00Z", value: 15000, kind: "listed" },
    ];
    const geometry = buildChartGeometry(points, 320);
    expect(geometry).not.toBeNull();
    if (!geometry) return;
    expect(geometry.yTicks[0]?.value).toBe(0);
    expect(geometry.highest).toBe(15000);
    expect(geometry.lowest).toBe(10000);
    expect(geometry.latest).toBe(15000);
    expect(geometry.listedSegments.length).toBeGreaterThan(0);
    expect(geometry.costDots).toHaveLength(1);
    expect(geometry.actualDots).toHaveLength(1);
    expect(geometry.costDots[0]!.size).toBeGreaterThan(geometry.actualDots[0]!.size);
    expect(geometry.costDots[0]!.x).toBeLessThan(geometry.actualDots[0]!.x);
    expect(geometry.xLabels.map((label) => label.label)).toHaveLength(new Set(geometry.xLabels.map((label) => label.label)).size);
    expect(geometry.xLabels.length).toBeLessThanOrEqual(3);
    for (let index = 1; index < geometry.xLabels.length; index += 1) {
      expect(geometry.xLabels[index]!.x).toBeGreaterThanOrEqual(
        geometry.xLabels[index - 1]!.x + CHART_LABEL_WIDTH,
      );
    }
    for (const label of geometry.xLabels) {
      expect(label.x).toBeGreaterThanOrEqual(0);
      expect(label.x + CHART_LABEL_WIDTH).toBeLessThanOrEqual(320);
    }
  });

  it("returns no chart geometry below two points", () => {
    expect(
      buildChartGeometry([{ at: "2026-12-01T00:00:00Z", value: 10000, kind: "listed" }], 320),
    ).toBeNull();
    expect(buildChartGeometry([], 320)).toBeNull();
  });
});
