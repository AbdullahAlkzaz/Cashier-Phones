import { describe, expect, it } from "vitest";
import { newPayRow, resolvePaymentPlan } from "./PaymentPanel";

const base = {
  total: 1700,
  methodsLoaded: true,
  activeMethod: "shop",
  splitRows: [] as ReturnType<typeof newPayRow>[],
};

describe("resolvePaymentPlan (PurchasesPage — payment section logic)", () => {
  it("المدفوع 0: لا تظهر الطريقة، الزر مفعّل", () => {
    const plan = resolvePaymentPlan({ ...base, paidNow: 0 });
    expect(plan.showMethod).toBe(false);
    expect(plan.buttonDisabled).toBe(false);
    expect(plan.splitSum).toBe(0);
  });

  it("جزئي (500 < 1700): تظهر الطريقة، المبلغ كامل عليها، الزر مفعّل", () => {
    const plan = resolvePaymentPlan({ ...base, paidNow: 500 });
    expect(plan.showMethod).toBe(true);
    expect(plan.isSplit).toBe(false);
    expect(plan.splits).toEqual([{ account: "shop", amount: 500 }]);
    expect(plan.buttonDisabled).toBe(false);
  });

  it("كامل (1700 = 1700): تظهر الطريقة، المبلغ كامل عليها، الزر مفعّل", () => {
    const plan = resolvePaymentPlan({ ...base, paidNow: 1700 });
    expect(plan.showMethod).toBe(true);
    expect(plan.splits).toEqual([{ account: "shop", amount: 1700 }]);
    expect(plan.buttonDisabled).toBe(false);
  });

  it("تقسيم متطابق (صفوف تجمع 1500 من 1500): زر مفعّل", () => {
    const plan = resolvePaymentPlan({
      total: 1500,
      methodsLoaded: true,
      activeMethod: "shop",
      paidNow: 1500,
      splitRows: [newPayRow("shop", "10"), newPayRow("w1", "5")],
    });
    expect(plan.showMethod).toBe(true);
    expect(plan.isSplit).toBe(true);
    expect(plan.splitSum).toBe(1500);
    expect(plan.buttonDisabled).toBe(false);
  });

  it("تقسيم غير متطابق: الزر معطّل مع رسالة", () => {
    const plan = resolvePaymentPlan({
      total: 1500,
      methodsLoaded: true,
      activeMethod: "shop",
      paidNow: 1600,
      splitRows: [newPayRow("shop", "10"), newPayRow("w1", "5")],
    });
    expect(plan.showMethod).toBe(true);
    expect(plan.buttonDisabled).toBe(true);
    expect(plan.disabledReason).toBeTruthy();
  });

  it("بدون مورد (فرد، مدفوع = الإجمالي): طريقة الدفع تظهر، الزر مفعّل", () => {
    // Caller-side: individual → no supplier required; resolvePaymentPlan with paidNow = total.
    const plan = resolvePaymentPlan({ ...base, paidNow: 1700 });
    expect(plan.showMethod).toBe(true);
    expect(plan.buttonDisabled).toBe(false);
  });

  it("طريقة غير مختارة (paidNow > 0): الزر معطّل", () => {
    const plan = resolvePaymentPlan({ ...base, paidNow: 500, activeMethod: "" });
    expect(plan.showMethod).toBe(true);
    expect(plan.buttonDisabled).toBe(true);
  });
});
