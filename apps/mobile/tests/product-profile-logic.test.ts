import { describe, expect, it } from "vitest";
import {
  buildPricePoints,
  filterPoints,
  formatShortDate,
  lastPurchaseLabel,
  marginPercent,
  marginPiasters,
  monthSales,
  movementDocLabel,
  priceSummary,
  signedQty,
  stockBadge,
  visibleProfileTabs,
} from "../src/inventory/profileLogic";

describe("product profile logic", () => {
  it("hides purchases/prices cost tab when cost is not allowed", () => {
    expect(visibleProfileTabs(false).map((t) => t.key)).toEqual(["movements", "sales", "prices"]);
    expect(visibleProfileTabs(true).map((t) => t.key)).toEqual(["movements", "sales", "purchases", "prices"]);
  });

  it("computes stock badge from balance and min qty", () => {
    expect(stockBadge(0, 2)).toEqual({ label: "نفد", tone: "out" });
    expect(stockBadge(2, 2)).toEqual({ label: "منخفض", tone: "low" });
    expect(stockBadge(5, 2)).toEqual({ label: "متاح", tone: "available" });
  });

  it("formats signed quantity and movement doc labels", () => {
    expect(signedQty(3)).toBe("+3");
    expect(signedQty(-1)).toBe("-1");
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

  it("picks last non-void purchase and formats date", () => {
    expect(lastPurchaseLabel([
      { id: 1, number: 1, invoice_date: "2026-12-01", status: "posted", qty: 1, unit_cost: 50, supplier_name: "أ" },
      { id: 2, number: 2, invoice_date: "2026-12-02", status: "void", qty: 1, unit_cost: 70, supplier_name: "ب" },
    ])).toEqual({ name: "أ", unitCost: 50 });
    expect(formatShortDate("2026-12-10")).toMatch(/2026/);
  });
});
