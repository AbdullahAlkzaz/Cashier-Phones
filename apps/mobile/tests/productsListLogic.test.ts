import { describe, expect, it } from "vitest";
import { stockChipLabel } from "../src/inventory/logic";

describe("stockChipLabel", () => {
  it("says نفد when out of stock", () => {
    expect(stockChipLabel({ stock_status: "out", current_qty: 0 })).toBe("نفد");
  });
  it("shows the quantity with a low marker", () => {
    expect(stockChipLabel({ stock_status: "low", current_qty: 3 })).toBe("3 · منخفض");
  });
  it("shows just the quantity when in stock", () => {
    expect(stockChipLabel({ stock_status: "in", current_qty: 12 })).toBe("12 قطعة");
  });
});
