import { describe, expect, it } from "vitest";
import {
  buildIndividualListParams,
  buildPurchaseListParams,
  hasActivePurchaseFilters,
  maskNationalId,
  mergePurchaseDetail,
  moneyOrDash,
  normalizePurchaseSearch,
  paymentStatusLabel,
  paymentStatusTone,
  purchaseKindLabel,
  purchasePartyLabel,
  purchaseStatusLabel,
  purchaseStatusTone,
  summaryCells,
} from "../src/purchases/logic";

describe("purchases logic", () => {
  it("maps kind/status/payment labels with safe fallbacks", () => {
    expect(purchaseKindLabel("products")).toBe("منتجات");
    expect(purchaseKindLabel("phones")).toBe("هواتف");
    expect(purchaseKindLabel("x")).toBe("غير معروف");
    expect(purchaseKindLabel(undefined)).toBe("غير معروف");

    expect(purchaseStatusLabel("void")).toBe("ملغية");
    expect(purchaseStatusLabel("posted")).toBe("مُرحّلة");
    expect(purchaseStatusLabel("weird")).toBe("غير معروف");

    expect(paymentStatusLabel("paid")).toBe("مدفوع");
    expect(paymentStatusLabel("partial")).toBe("مدفوع جزئيًا");
    expect(paymentStatusLabel("unpaid")).toBe("غير مدفوع");
    expect(paymentStatusLabel("other")).toBe("غير معروف");

    expect(purchaseStatusTone("void")).toBe("canceled");
    expect(purchaseStatusTone("unknown")).toBe("in_progress");
    expect(paymentStatusTone("unpaid")).toBe("out");
    expect(paymentStatusTone("nope")).toBe("canceled");
  });

  it("normalizes search (Arabic digits, trim, max length)", () => {
    expect(normalizePurchaseSearch("  ١٢٣٤٥  ", 40)).toBe("12345");
    expect(normalizePurchaseSearch("abc", 2)).toBe("ab");
    expect(normalizePurchaseSearch("٠٠١", 60)).toBe("001");
  });

  it("builds purchase list params and drops empty filters", () => {
    expect(
      buildPurchaseListParams(
        {
          search: " ١٢ ",
          kind: "phones",
          payment_status: "partial",
          supplier_id: 7,
          date_from: "2026-01-01",
          date_to: "2026-01-31",
        },
        2,
        20,
      ),
    ).toEqual({
      search: "12",
      kind: "phones",
      payment_status: "partial",
      supplier_id: 7,
      date_from: "2026-01-01",
      date_to: "2026-01-31",
      page: 2,
      page_size: 20,
    });

    expect(
      buildPurchaseListParams(
        { search: "   ", kind: "", payment_status: "", supplier_id: null, date_from: "", date_to: " " },
        1,
        20,
      ),
    ).toEqual({ page: 1, page_size: 20 });
  });

  it("builds individual list params with 60-char normalized limit", () => {
    const long = "١٢٣٤٥٦٧٨٩٠".repeat(10); // 100 Arabic digits
    const params = buildIndividualListParams(long, 1, 20);
    expect(params.page).toBe(1);
    expect(params.page_size).toBe(20);
    expect(params.search).toHaveLength(60);
    expect(params.search).toMatch(/^1234567890/);
    expect(buildIndividualListParams("   ", 1, 20)).toEqual({ page: 1, page_size: 20 });
  });

  it("labels supplier/individual party safely", () => {
    expect(purchasePartyLabel({ supplier_name: "مورد أ" })).toBe("مورد أ");
    expect(purchasePartyLabel({ supplier_name: null })).toBe("مورد غير محدد");
    expect(purchasePartyLabel({ is_individual: true, seller_name: "أحمد" })).toBe("فرد · أحمد");
    expect(purchasePartyLabel({ is_individual: 1, seller_name: "  " })).toBe("فرد");
    expect(purchasePartyLabel({ seller_name: "س" })).toBe("فرد · س");
  });

  it("masks national id to last 4 digits only", () => {
    expect(maskNationalId("29801011234567")).toBe("••••4567");
    expect(maskNationalId("٢٩٨٠١٠١١٢٣٤٥٦٧")).toBe("••••4567");
    expect(maskNationalId("1234")).toBe("••••1234");
    expect(maskNationalId("123")).toBeNull();
    expect(maskNationalId(null)).toBeNull();
    expect(maskNationalId(undefined)).toBeNull();
  });

  it("merges list money row into detail only when ids match", () => {
    const detail = { id: 5, number: 10, total: 5000, status: "posted" as const };
    expect(mergePurchaseDetail(detail, null)).toEqual({ detail, money: null });
    expect(mergePurchaseDetail(detail, { id: 6, number: 10, paid: 1000, returned: 200, remaining: 4800, payment_status: "partial" })).toEqual({ detail, money: null });
    expect(mergePurchaseDetail(detail, { id: 5, number: 10, paid: 1000, returned: 200, remaining: 4800, payment_status: "partial" })).toEqual({
      detail,
      money: { paid: 1000, returned: 200, remaining: 4800, payment_status: "partial" },
    });
  });

  it("returns null money when list row is missing (fact 1)", () => {
    const detail = { id: 9, number: 99, total: 1234, status: "posted" as const };
    const merged = mergePurchaseDetail(detail, undefined);
    expect(merged.money).toBeNull();
  });

  it("formats summary with missing fields safely", () => {
    expect(summaryCells(null)).toEqual({ monthPurchases: "—", payable: "—", overdue: "—" });
    expect(summaryCells({ month_purchases: 0, payable: 1500, overdue_amount: undefined })).toEqual({
      monthPurchases: "0.00 ج.م",
      payable: "15.00 ج.م",
      overdue: "—",
    });
  });

  it("moneyOrDash handles non-integers safely", () => {
    expect(moneyOrDash(100)).toBe("1.00 ج.م");
    expect(moneyOrDash(null)).toBe("—");
    expect(moneyOrDash(undefined)).toBe("—");
    expect(moneyOrDash(1.5)).toBe("—");
  });

  it("detects active filters", () => {
    expect(hasActivePurchaseFilters({})).toBe(false);
    expect(hasActivePurchaseFilters({ search: "x" })).toBe(false); // search is not a filter chip
    expect(hasActivePurchaseFilters({ kind: "phones" })).toBe(true);
    expect(hasActivePurchaseFilters({ supplier_id: 3 })).toBe(true);
    expect(hasActivePurchaseFilters({ date_from: "2026-01-01" })).toBe(true);
  });
});
