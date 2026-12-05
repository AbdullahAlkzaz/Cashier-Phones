import { describe, expect, it } from "vitest";
import { resultMeta } from "../src/repositories/searchRepository.js";

describe("search result meta", () => {
  it("gives a sale its total and date", () => {
    expect(
      resultMeta({ type: "sale", data: { total: 150_000, invoice_date: "2026-12-02", cost: 9 } }),
    ).toEqual({ amount: 150_000, date: "2026-12-02" });
  });

  it("gives a purchase invoice its total and date", () => {
    expect(resultMeta({ type: "purchase", data: { total: 80_000, invoice_date: "2026-12-01" } })).toEqual({
      amount: 80_000,
      date: "2026-12-01",
    });
  });

  it("gives a repair the final price, else the estimate, plus the received date", () => {
    expect(
      resultMeta({ type: "repair", data: { final_price: 5_000, estimated_price: 4_000, received_at: "2026-11-28T10:00:00Z" } }),
    ).toEqual({ amount: 5_000, date: "2026-11-28T10:00:00Z" });
    expect(resultMeta({ type: "repair", data: { final_price: null, estimated_price: 4_000 } })).toEqual({
      amount: 4_000,
    });
  });

  it("returns nothing when there is no usable value, and for other types", () => {
    expect(resultMeta({ type: "repair", data: { final_price: null, estimated_price: null } })).toBeUndefined();
    expect(resultMeta({ type: "customer", data: { total: 5 } })).toBeUndefined();
    expect(resultMeta({ type: "sale" })).toBeUndefined();
  });
});
