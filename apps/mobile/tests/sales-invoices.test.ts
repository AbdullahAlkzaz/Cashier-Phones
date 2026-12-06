import { describe, expect, it } from "vitest";
import {
  customerLabel,
  hasMorePages,
  invoiceChips,
  invoiceDay,
  paymentChip,
  saleItemName,
} from "../src/sales/invoices";
import { consumeNewSale, onNewSaleRequest, requestNewSale } from "../src/sales/intent";

describe("invoice list helpers", () => {
  it("shows the day and a cash label for walk-in sales", () => {
    expect(invoiceDay("2026-12-06T10:00:00.000Z")).toBe("2026-12-06");
    expect(invoiceDay(null)).toBe("");
    expect(customerLabel(" ")).toBe("بيع نقدي");
    expect(customerLabel("علي")).toBe("علي");
  });

  it("marks void and returned invoices", () => {
    expect(invoiceChips({ status: "posted", return_status: "none" })).toEqual([]);
    expect(invoiceChips({ status: "void", return_status: "none" })[0]?.label).toBe("ملغاة");
    expect(invoiceChips({ status: "posted", return_status: "partial" })[0]?.label).toBe("مرتجع جزئي");
    expect(invoiceChips({ status: "posted", return_status: "full" })[0]?.label).toBe("مرتجع كامل");
  });

  it("names payment states and items", () => {
    expect(paymentChip("paid")?.label).toBe("مدفوعة");
    expect(paymentChip("partial")?.label).toBe("دفع جزئي");
    expect(paymentChip("unpaid")?.label).toBe("غير مدفوعة");
    expect(paymentChip("x")).toBeNull();
    expect(saleItemName({ product_name: "كفر" })).toBe("كفر");
    expect(saleItemName({ phone_brand: "ابل", phone_model: "iPhone 11" })).toBe("ابل iPhone 11");
    expect(saleItemName({})).toBe("صنف");
  });

  it("knows when another page exists", () => {
    expect(hasMorePages(20, 45)).toBe(true);
    expect(hasMorePages(45, 45)).toBe(false);
  });
});

describe("new sale request from the + button", () => {
  it("is delivered once and expires", () => {
    let calls = 0;
    const off = onNewSaleRequest(() => {
      calls += 1;
    });
    requestNewSale(1000);
    expect(calls).toBe(1);
    expect(consumeNewSale(2000)).toBe(true);
    expect(consumeNewSale(2000)).toBe(false);
    requestNewSale(1000);
    expect(consumeNewSale(1000 + 60_000)).toBe(false);
    off();
  });
});
