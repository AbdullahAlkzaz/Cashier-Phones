import { describe, expect, it } from "vitest";
import { priceDiffLabel, validatePriceRequest } from "../src/repairs/priceRequest";

describe("validatePriceRequest", () => {
  it("rejects empty/invalid price", () => {
    const r = validatePriceRequest({ text: "", reason: "سبب", agreed: 10000, held: 0 });
    expect(r.error).toBe("اكتب سعرًا جديدًا صحيحًا");
    expect(r.newPrice).toBeNull();
  });

  it("rejects unchanged price", () => {
    const r = validatePriceRequest({ text: "100", reason: "سبب", agreed: 10000, held: 0 });
    expect(r.error).toBe("السعر الجديد هو نفس السعر الحالي");
    expect(r.newPrice).toBe(10000);
  });

  it("rejects price below held deposit", () => {
    const r = validatePriceRequest({ text: "50", reason: "سبب", agreed: 10000, held: 8000 });
    expect(r.error).toBe("السعر أقل من العربون المحتجز");
    expect(r.newPrice).toBe(5000);
  });

  it("requires a reason", () => {
    const r = validatePriceRequest({ text: "150", reason: "   ", agreed: 10000, held: 0 });
    expect(r.reasonError).toBe("اكتب سبب تعديل السعر");
    expect(r.error).toBeNull();
    expect(r.newPrice).toBe(15000);
  });

  it("accepts a valid increase", () => {
    const r = validatePriceRequest({ text: "150", reason: "قطعة إضافية", agreed: 10000, held: 2000 });
    expect(r.error).toBeNull();
    expect(r.reasonError).toBeNull();
    expect(r.newPrice).toBe(15000);
    expect(r.diff).toBe(5000);
  });

  it("accepts a valid decrease above held", () => {
    const r = validatePriceRequest({ text: "80", reason: "خصم", agreed: 10000, held: 2000 });
    expect(r.error).toBeNull();
    expect(r.diff).toBe(-2000);
  });

  it("accepts setting a price when none agreed yet", () => {
    const r = validatePriceRequest({ text: "200", reason: "تحديد", agreed: null, held: 0 });
    expect(r.error).toBeNull();
    expect(r.diff).toBeNull();
  });
});

describe("priceDiffLabel", () => {
  it("formats positive/negative/zero", () => {
    expect(priceDiffLabel(5000)).toBe("+50");
    expect(priceDiffLabel(-2550)).toBe("-25.50");
    expect(priceDiffLabel(0)).toBeNull();
    expect(priceDiffLabel(null)).toBeNull();
  });
});
