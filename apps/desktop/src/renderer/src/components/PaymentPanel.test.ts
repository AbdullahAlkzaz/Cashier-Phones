import { describe, expect, it } from "vitest";
import { evaluatePayments, newPayRow, resolvePaymentPlan } from "./PaymentPanel";
import { buildSaleBody } from "../pages/SaleCreatePage";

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

describe("evaluatePayments — بيع آجل بعميل مسمّى", () => {
  const row = newPayRow("shop", "5");

  it("الصف الواحد في الكاش يبقي العقد القديم: كامل المبلغ دون كتابة", () => {
    const ev = evaluatePayments([newPayRow("shop")], 1700);
    expect(ev).toMatchObject({ splits: [{ account: "shop", amount: 1700 }], paid: 1700, remaining: 0, valid: true });
  });

  it("دفعة جزئية: مبلغ أقل من الإجمالي ويبقى الباقي دينًا", () => {
    const ev = evaluatePayments([{ ...row, text: "5" }], 1700, true);
    expect(ev).toMatchObject({ splits: [{ account: "shop", amount: 500 }], paid: 500, remaining: 1200, valid: true });
  });

  it("الجزئي يرفض المبلغ المساوي للإجمالي أو الأكبر منه", () => {
    expect(evaluatePayments([{ ...row, text: "17" }], 1700, true).valid).toBe(false);
    expect(evaluatePayments([{ ...row, text: "18" }], 1700, true).valid).toBe(false);
  });
});

describe("buildSaleBody — عقد الدفع في فاتورة البيع", () => {
  const draft = {
    requestId: "r1",
    kind: "products" as const,
    date: "2026-11-30",
    items: [{ kind: "product", product_id: 3, qty: 1, unit_price: 1700 }],
    customer: { id: 9, name: "أحمد", phone: null, credit_limit: 0, remaining: 0 },
    splits: [{ account: "shop", amount: 500 }],
    splitsForFull: [{ account: "shop", amount: 1700 }],
  };

  it("الكاش: لا حقل payments ولا عميل", () => {
    const body = buildSaleBody({ ...draft, mode: "cash", splits: draft.splitsForFull });
    expect(Object.prototype.hasOwnProperty.call(body, "payments")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(body, "customer_id")).toBe(false);
  });

  it("الآجل الكامل: payments فارغة صراحة مع اسم العميل", () => {
    const body = buildSaleBody({ ...draft, mode: "full" });
    expect(body.payments).toEqual([]);
    expect(body.customer_id).toBe(9);
  });

  it("الجزئي: دفعة غير فارغة أقل من الإجمالي مع اسم العميل", () => {
    const body = buildSaleBody({ ...draft, mode: "partial" });
    expect(body.customer_id).toBe(9);
    expect(body.payments).toEqual([{ account: "shop", amount: 500 }]);
  });
});
