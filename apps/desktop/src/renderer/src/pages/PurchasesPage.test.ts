import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { resolvePaidNow } from "./PurchasesPage";

describe("resolvePaidNow (PurchasesPage — Part B, task 001)", () => {
  it("المدفوع الآن = 0", () => {
    expect(resolvePaidNow({ isIndividual: false, total: 800, paidNowStr: "0" })).toBe(0);
  });

  it("جزئي: 300 من إجمالي 800", () => {
    expect(resolvePaidNow({ isIndividual: false, total: 800, paidNowStr: "3" })).toBe(300);
  });

  it("كامل: default = إجمالي 800", () => {
    expect(resolvePaidNow({ isIndividual: false, total: 800, paidNowStr: "" })).toBe(800);
  });

  it("بدون مورد (بائع فرد) → الإجمالي", () => {
    expect(resolvePaidNow({ isIndividual: true, total: 800, paidNowStr: "" })).toBe(800);
  });
});

describe("PurchasesPage invoice date defaults to Cairo", () => {
  it("uses the shared cairoDate helper instead of UTC toISOString", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(join(here, "PurchasesPage.tsx"), "utf8");
    expect(source.includes('from "../lib/cairoDate"')).toBe(true);
    expect(source.includes("new Date().toISOString().slice(0, 10)")).toBe(false);
  });
});
