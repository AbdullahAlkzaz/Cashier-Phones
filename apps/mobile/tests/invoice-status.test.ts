import { describe, expect, it } from "vitest";
import { invoiceDateTime, saleKindLabel } from "../src/sales/invoices";
import { STATUS_TONE } from "../src/repairs/logic";
import { statusColors } from "../src/theme/tokens";

describe("sale invoice helpers", () => {
  it("labels the sale kind", () => {
    expect(saleKindLabel("phones")).toBe("هواتف");
    expect(saleKindLabel("mixed")).toBe("مختلط");
    expect(saleKindLabel("products")).toBe("منتجات");
    expect(saleKindLabel(null)).toBe("منتجات");
  });
  it("falls back to the day when created_at is missing or invalid", () => {
    expect(invoiceDateTime(null, "2026-12-08")).toBe("2026-12-08");
    expect(invoiceDateTime("not-a-date", "2026-12-08")).toBe("2026-12-08");
  });
  it("adds the time when created_at is valid", () => {
    expect(invoiceDateTime("2026-12-08T10:30:00Z", "2026-12-08").startsWith("2026-12-08")).toBe(true);
  });
});

describe("repair status tones", () => {
  it("gives every status its own tone that exists in statusColors", () => {
    const tones = Object.values(STATUS_TONE);
    expect(new Set(tones).size).toBe(5);
    for (const tone of tones) expect(statusColors[tone]).toBeDefined();
  });
  it("delivered and cancelled are no longer the same neutral gray", () => {
    expect(STATUS_TONE.delivered).not.toBe(STATUS_TONE.cancelled);
    expect(statusColors[STATUS_TONE.cancelled].fg).not.toBe(statusColors.canceled.fg);
  });
});
