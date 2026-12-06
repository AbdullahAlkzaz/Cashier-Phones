import { beforeEach, describe, expect, it } from "vitest";
import {
  claimAutoPrint,
  classifyPrintError,
  printButtonLabel,
  receiptItemName,
  resetAutoPrint,
} from "../src/sales/receiptPrint";

describe("claimAutoPrint", () => {
  beforeEach(() => resetAutoPrint());

  it("allows the automatic print once per sale", () => {
    expect(claimAutoPrint(10)).toBe(true);
    expect(claimAutoPrint(10)).toBe(false);
    expect(claimAutoPrint(10)).toBe(false);
  });

  it("tracks each sale separately", () => {
    expect(claimAutoPrint(1)).toBe(true);
    expect(claimAutoPrint(2)).toBe(true);
    expect(claimAutoPrint(1)).toBe(false);
  });
});

describe("classifyPrintError", () => {
  it("treats a timeout as unknown, not failed", () => {
    const out = classifyPrintError({ status: 0, code: "TIMEOUT", messageAr: "انتهت مهلة الاتصال بالخادم" });
    expect(out.status).toBe("unknown");
    expect(out.message).toContain("الطابعة");
  });

  it("treats no connection as unknown", () => {
    expect(classifyPrintError({ status: 0, code: "NO_CONNECTION" }).status).toBe("unknown");
  });

  it("explains a missing permission", () => {
    const out = classifyPrintError({ status: 403, code: "FORBIDDEN", messageAr: "x" });
    expect(out.status).toBe("failed");
    expect(out.message).toContain("صلاحية");
  });

  it("shows the server's Arabic message for printer problems", () => {
    const out = classifyPrintError({
      status: 502,
      code: "PRINTER_UNREACHABLE",
      messageAr: "تعذر الاتصال بالطابعة. تأكد أنها تعمل ومتصلة بالشبكة",
    });
    expect(out).toEqual({
      status: "failed",
      message: "تعذر الاتصال بالطابعة. تأكد أنها تعمل ومتصلة بالشبكة",
    });
  });

  it("falls back to a generic message", () => {
    expect(classifyPrintError(new Error("boom")).message).toBe("تعذرت الطباعة.");
    expect(classifyPrintError(null).message).toBe("تعذرت الطباعة.");
    expect(classifyPrintError(undefined).status).toBe("failed");
  });
});

describe("receiptItemName", () => {
  it("prefers the product name", () => {
    expect(receiptItemName({ product_name: " شاحن ", phone_brand: "Samsung" })).toBe("شاحن");
  });

  it("builds a phone name from brand and model", () => {
    expect(receiptItemName({ product_name: null, phone_brand: "Samsung", phone_model: "A15" })).toBe("Samsung A15");
    expect(receiptItemName({ phone_brand: null, phone_model: "A15" })).toBe("A15");
  });

  it("never returns an empty name", () => {
    expect(receiptItemName({})).toBe("صنف");
  });
});

describe("printButtonLabel", () => {
  it("changes with the state", () => {
    expect(printButtonLabel("idle")).toBe("طباعة الإيصال");
    expect(printButtonLabel("printing")).toBe("جارٍ الطباعة...");
    expect(printButtonLabel("sent")).toBe("طباعة نسخة أخرى");
    expect(printButtonLabel("failed")).toBe("إعادة الطباعة");
    expect(printButtonLabel("unknown")).toBe("إعادة الطباعة");
  });
});
