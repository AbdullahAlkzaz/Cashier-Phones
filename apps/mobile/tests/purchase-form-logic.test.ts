import { describe, expect, it } from "vitest";
import { computeInvoiceTotals } from "@cashier/shared";
import {
  buildPurchaseEditPatch,
  buildPurchasePayments,
  buildPurchasePayload,
  buildPurchaseReturnBody,
  collectPurchaseErrors,
  compareSavedPurchase,
  firstErrorStep,
  initialPurchaseFormValues,
  isDuplicatePurchaseRequestError,
  makeIdempotencyKey,
  mergePhoneImagesByImei,
  normalizeEgPhone,
  normalizeImeiInput,
  preparePurchaseSubmit,
  returnableUnavailableReason,
  validateAttachmentDeleteReason,
  type CategoryOption,
  type PayRow,
  type PhoneLine,
  type ProductLine,
  type PurchaseFormValues,
} from "../src/purchases/purchaseForm";

function baseValues(): PurchaseFormValues {
  return initialPurchaseFormValues();
}

function productLine(overrides: Partial<ProductLine> = {}): ProductLine {
  return {
    localId: "p1",
    isNew: false,
    product_id: 10,
    product_name: "جراب",
    name: "جراب",
    type: "accessory",
    category_id: "",
    sku: "",
    barcode: "",
    qty: "2",
    unit_cost: "50",
    sale_price: "",
    min_qty: "0",
    ...overrides,
  };
}

function newProductLine(overrides: Partial<ProductLine> = {}): ProductLine {
  return {
    localId: "np1",
    isNew: true,
    name: "سماعة",
    type: "accessory",
    category_id: "",
    sku: "SKU1",
    barcode: "12345678",
    qty: "1",
    unit_cost: "30",
    sale_price: "45",
    min_qty: "1",
    ...overrides,
  };
}

function phoneLine(overrides: Partial<PhoneLine> = {}): PhoneLine {
  return {
    localId: "ph1",
    brand: "Samsung",
    model: "A15",
    storage: "128GB",
    color: "Black",
    imei: "490154203237518",
    imei2: "",
    serial: "S1",
    condition: "new",
    condition_notes: "",
    unit_cost: "5000",
    sale_price: "5500",
    min_sale_price: "0",
    images: [],
    ...overrides,
  };
}

const categories: CategoryOption[] = [{ id: 1, name: "اكسسوارات" }];

describe("purchaseForm", () => {
  it("builds payload for existing products from supplier", () => {
    const values: PurchaseFormValues = {
      ...baseValues(),
      kind: "products",
      source: "supplier",
      supplier_id: "7",
      notes: "ملاحظة",
      paid_now: "100",
      productLines: [productLine()],
    };
    const res = preparePurchaseSubmit({
      requestId: "req-1",
      values,
      taxSettings: null,
      suppliersAvailable: true,
      paymentMethodsAvailable: false,
      isOwner: false,
      paymentRows: [{ id: "r1", account: "cash", amount: 10000 }],
      categories,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.request_id).toBe("req-1");
    expect(res.payload.kind).toBe("products");
    expect(res.payload.supplier_id).toBe(7);
    expect(res.payload.new_supplier).toBeUndefined();
    expect(res.payload.seller).toBeUndefined();
    expect(res.payload.paid_now).toBe(10000);
    expect(res.payload.payments).toBeUndefined(); // methods unavailable => omit payments (fact 11)
    expect(res.payload.items).toEqual([{ product_id: 10, qty: 2, unit_cost: 5000 }]);
    expect(res.payload.notes).toBe("ملاحظة");
    expect(res.expected).toEqual({ total: 10000, itemCount: 1 });
  });

  it("builds payload for new product with category/sku/barcode", () => {
    const values: PurchaseFormValues = {
      ...baseValues(),
      kind: "products",
      source: "supplier",
      supplier_id: "2",
      paid_now: "30",
      productLines: [newProductLine({ category_id: "1" })],
    };
    const res = preparePurchaseSubmit({
      requestId: "req-2",
      values,
      taxSettings: null,
      suppliersAvailable: true,
      paymentMethodsAvailable: false,
      isOwner: false,
      paymentRows: [],
      categories,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.items).toEqual([
      {
        new_product: {
          name: "سماعة",
          type: "accessory",
          category_id: 1,
          sku: "SKU1",
          barcode: "12345678",
          sale_price: 4500,
          min_qty: 1,
        },
        qty: 1,
        unit_cost: 3000,
      },
    ]);
  });

  it("builds payload for supplier phone purchase", () => {
    const values: PurchaseFormValues = {
      ...baseValues(),
      kind: "phones",
      source: "supplier",
      supplier_id: "3",
      paid_now: "5000",
      phoneLines: [phoneLine()],
    };
    const res = preparePurchaseSubmit({
      requestId: "req-3",
      values,
      taxSettings: null,
      suppliersAvailable: true,
      paymentMethodsAvailable: false,
      isOwner: false,
      paymentRows: [],
      categories,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.kind).toBe("phones");
    expect(res.payload.supplier_id).toBe(3);
    expect(res.payload.seller).toBeUndefined();
    const items = res.payload.items as any[];
    expect(items[0].phone.brand).toBe("Samsung");
    expect(items[0].phone.imei).toBe("490154203237518");
    expect(items[0].phone.condition).toBe("new");
    expect(items[0].qty).toBe(1);
    expect(items[0].unit_cost).toBe(500000);
  });

  it("builds payload for individual used phone (seller only, no supplier)", () => {
    const values: PurchaseFormValues = {
      ...baseValues(),
      kind: "phones",
      source: "individual",
      seller_name: "أحمد",
      seller_phone: "01012345678",
      seller_national_id: "29801011234567",
      paid_now: "5000",
      phoneLines: [phoneLine({ condition: "used", condition_notes: "خدش", min_sale_price: "4500", sale_price: "5500" })],
    };
    const res = preparePurchaseSubmit({
      requestId: "req-4",
      values,
      taxSettings: null,
      suppliersAvailable: true,
      paymentMethodsAvailable: false,
      isOwner: false,
      paymentRows: [],
      categories,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.supplier_id).toBeUndefined();
    expect(res.payload.new_supplier).toBeUndefined();
    expect(res.payload.seller).toEqual({ name: "أحمد", phone: "01012345678", national_id: "29801011234567" });
    expect(res.payload.paid_now).toBe(500000); // individual = total
    const items = res.payload.items as any[];
    expect(items[0].phone.condition).toBe("used");
    expect(items[0].phone.condition_notes).toBe("خدش");
    expect(items[0].phone.min_sale_price).toBe(450000);
  });

  it("rejects combining supplier_id/new_supplier/seller by construction", () => {
    const values: PurchaseFormValues = {
      ...baseValues(),
      kind: "products",
      source: "supplier",
      new_supplier: true,
      new_supplier_name: "مورد جديد",
      supplier_id: "99",
      paid_now: "50",
      productLines: [productLine()],
    };
    const res = preparePurchaseSubmit({
      requestId: "req-x",
      values,
      taxSettings: null,
      suppliersAvailable: true,
      paymentMethodsAvailable: false,
      isOwner: false,
      paymentRows: [],
      categories,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.new_supplier).toEqual({ name: "مورد جديد" });
    expect(res.payload.supplier_id).toBeUndefined();
    expect(res.payload.seller).toBeUndefined();
  });

  it("enforces paid_now for supplier (can be 0..total) and individual (=total)", () => {
    const supplierZero: PurchaseFormValues = {
      ...baseValues(), kind: "products", source: "supplier", supplier_id: "1", paid_now: "0",
      productLines: [productLine({ qty: "1", unit_cost: "100" })],
    };
    const r0 = preparePurchaseSubmit({ requestId: "r", values: supplierZero, taxSettings: null, suppliersAvailable: true, paymentMethodsAvailable: false, isOwner: false, paymentRows: [], categories });
    expect(r0.ok).toBe(true);
    if (r0.ok) expect(r0.payload.paid_now).toBe(0);

    const over: PurchaseFormValues = { ...supplierZero, paid_now: "200" };
    const rOver = preparePurchaseSubmit({ requestId: "r", values: over, taxSettings: null, suppliersAvailable: true, paymentMethodsAvailable: false, isOwner: false, paymentRows: [], categories });
    expect(rOver.ok).toBe(false);
    if (!rOver.ok) expect(rOver.errors.paid_now).toBeTruthy();
  });

  it("validates payment rows sum = paid_now when methods available", () => {
    const rows: PayRow[] = [
      { id: "1", account: "cash", amount: 6000 },
      { id: "2", account: "wallet", amount: 4000 },
    ];
    expect(buildPurchasePayments({ paidNow: 10000, methodsAvailable: true, rows })).toEqual({ ok: true, payments: [{ account: "cash", amount: 6000 }, { account: "wallet", amount: 4000 }] });
    expect(buildPurchasePayments({ paidNow: 10000, methodsAvailable: true, rows: [{ id: "1", account: "cash", amount: 1000 }] }).ok).toBe(false);
    // fact 11: methods unavailable => omit payments
    expect(buildPurchasePayments({ paidNow: 10000, methodsAvailable: false, rows })).toEqual({ ok: true, payments: undefined });
    // paid_now 0 => no payments
    expect(buildPurchasePayments({ paidNow: 0, methodsAvailable: true, rows })).toEqual({ ok: true, payments: undefined });
  });

  it("handles EGP conversion, Arabic digits, and null", () => {
    expect(normalizeEgPhone("٠١٠١٢٣٤٥٦٧٨")).toBe("01012345678");
    expect(normalizeEgPhone("+201012345678")).toBe("01012345678");
    expect(normalizeEgPhone("00201012345678")).toBe("01012345678");
    const values: PurchaseFormValues = {
      ...baseValues(), kind: "products", source: "supplier", supplier_id: "1", paid_now: "٢٥",
      productLines: [productLine({ unit_cost: "١٢٫٥", qty: "2" })],
    };
    const res = preparePurchaseSubmit({ requestId: "r", values, taxSettings: null, suppliersAvailable: true, paymentMethodsAvailable: false, isOwner: false, paymentRows: [], categories });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect((res.payload.items as any[])[0].unit_cost).toBe(1250);
      expect(res.payload.paid_now).toBe(2500);
    }

    const bad: PurchaseFormValues = { ...values, productLines: [productLine({ unit_cost: "" })] };
    const badRes = preparePurchaseSubmit({ requestId: "r", values: bad, taxSettings: null, suppliersAvailable: true, paymentMethodsAvailable: false, isOwner: false, paymentRows: [], categories });
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) expect(badRes.errors.productLines[0]?.unit_cost).toContain("سعر الشراء");
  });

  it("validates national id and phone", () => {
    const values: PurchaseFormValues = {
      ...baseValues(), kind: "phones", source: "individual",
      seller_name: "أ", seller_phone: "123", seller_national_id: "123",
      paid_now: "5000", phoneLines: [phoneLine({ condition: "used", condition_notes: "ok", min_sale_price: "100", sale_price: "5000" })],
    };
    const res = preparePurchaseSubmit({ requestId: "r", values, taxSettings: null, suppliersAvailable: true, paymentMethodsAvailable: false, isOwner: false, paymentRows: [], categories });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.seller_name).toBeTruthy();
      expect(res.errors.seller_phone).toBeTruthy();
      expect(res.errors.seller_national_id).toBeTruthy();
    }
  });

  it("validates IMEI Luhn and duplicate within invoice", () => {
    const values: PurchaseFormValues = {
      ...baseValues(), kind: "phones", source: "supplier", supplier_id: "1", paid_now: "10000",
      phoneLines: [
        phoneLine({ localId: "a", imei: "490154203237518" }),
        phoneLine({ localId: "b", imei: "490154203237518" }),
      ],
    };
    const res = preparePurchaseSubmit({ requestId: "r", values, taxSettings: null, suppliersAvailable: true, paymentMethodsAvailable: false, isOwner: false, paymentRows: [], categories });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.phoneLines[1]?.imei).toContain("مكرر");

    const badLuhn: PurchaseFormValues = { ...values, phoneLines: [phoneLine({ imei: "12345678901234" })] };
    const bad = preparePurchaseSubmit({ requestId: "r", values: badLuhn, taxSettings: null, suppliersAvailable: true, paymentMethodsAvailable: false, isOwner: false, paymentRows: [], categories });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.phoneLines[0]?.imei).toContain("IMEI");
  });

  it("enforces used-phone conditions (notes + min_sale_price)", () => {
    const values: PurchaseFormValues = {
      ...baseValues(), kind: "phones", source: "supplier", supplier_id: "1", paid_now: "5000",
      phoneLines: [phoneLine({ condition: "used", condition_notes: "", min_sale_price: "0", sale_price: "5000" })],
    };
    const res = preparePurchaseSubmit({ requestId: "r", values, taxSettings: null, suppliersAvailable: true, paymentMethodsAvailable: false, isOwner: false, paymentRows: [], categories });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.phoneLines[0]?.condition_notes).toBeTruthy();
      expect(res.errors.phoneLines[0]?.min_sale_price).toBeTruthy();
    }

    const badMin: PurchaseFormValues = {
      ...values,
      phoneLines: [phoneLine({ condition: "used", condition_notes: "خدش", min_sale_price: "6000", sale_price: "5000" })],
    };
    const res2 = preparePurchaseSubmit({ requestId: "r", values: badMin, taxSettings: null, suppliersAvailable: true, paymentMethodsAvailable: false, isOwner: false, paymentRows: [], categories });
    expect(res2.ok).toBe(false);
    if (!res2.ok) expect(res2.errors.phoneLines[0]?.min_sale_price).toContain("≤");
  });

  it("keeps request_id stable across attempts and changes after success", () => {
    const id1 = makeIdempotencyKey();
    const id2 = makeIdempotencyKey();
    expect(id1).not.toBe(id2);
    // simulate reuse: same key used twice
    const values: PurchaseFormValues = {
      ...baseValues(), kind: "products", source: "supplier", supplier_id: "1", paid_now: "100",
      productLines: [productLine()],
    };
    const a = preparePurchaseSubmit({ requestId: "fixed", values, taxSettings: null, suppliersAvailable: true, paymentMethodsAvailable: false, isOwner: false, paymentRows: [], categories });
    const b = preparePurchaseSubmit({ requestId: "fixed", values, taxSettings: null, suppliersAvailable: true, paymentMethodsAvailable: false, isOwner: false, paymentRows: [], categories });
    expect(a.ok && b.ok && a.payload.request_id).toBe("fixed");
    expect(a.ok && b.ok && b.payload.request_id).toBe("fixed");
  });

  it("compares saved purchase with expected (fact 7)", () => {
    expect(compareSavedPurchase({ total: 1000, items: [{ id: 1 }] }, { total: 1000, itemCount: 1 })).toEqual({ mismatch: false, message: null });
    expect(compareSavedPurchase({ total: 2000, items: [{ id: 1 }] }, { total: 1000, itemCount: 1 }).mismatch).toBe(true);
    expect(compareSavedPurchase({ total: 1000, items: [{ id: 1 }, { id: 2 }] }, { total: 1000, itemCount: 1 }).mismatch).toBe(true);
    expect(compareSavedPurchase({ total: 1000, items: [] }, { total: 1000, itemCount: 1 }).message).toContain("قيم مختلفة");
  });

  it("detects duplicate purchase request code", () => {
    expect(isDuplicatePurchaseRequestError({ code: "DUPLICATE_PURCHASE_REQUEST", status: 409 })).toBe(true);
    expect(isDuplicatePurchaseRequestError({ code: "OTHER" })).toBe(false);
  });

  it("requires supplier with clear message when remaining > 0", () => {
    const values: PurchaseFormValues = {
      ...baseValues(),
      kind: "products",
      source: "supplier",
      supplier_id: "",
      new_supplier: false,
      paid_now: "0",
      productLines: [productLine({ qty: "1", unit_cost: "100" })],
    };
    const res = preparePurchaseSubmit({ requestId: "r", values, taxSettings: null, suppliersAvailable: true, paymentMethodsAvailable: false, isOwner: false, paymentRows: [], categories });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.supplier_id).toBe("لازم تحدد المورد عشان الباقي يتسجل دين عليه");
    }

    const newSupp: PurchaseFormValues = { ...values, new_supplier: true, new_supplier_name: "" };
    const res2 = preparePurchaseSubmit({ requestId: "r", values: newSupp, taxSettings: null, suppliersAvailable: true, paymentMethodsAvailable: false, isOwner: false, paymentRows: [], categories });
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.errors.new_supplier_name).toBe("لازم تحدد المورد أو تضيف مورد جديد عشان الباقي يتسجل دين عليه");
    }
  });

  it("collects ordered error issues with step and field target", () => {
    const issues = collectPurchaseErrors({
      supplier_id: "لازم تحدد المورد عشان الباقي يتسجل دين عليه",
      productLines: [{ unit_cost: "أدخل سعر الشراء بصورة صحيحة" }],
      phoneLines: [],
      paid_now: "المبلغ المدفوع الآن غير صحيح",
    });
    expect(issues.map((i) => ({ step: i.step, field: i.field, lineIndex: i.lineIndex }))).toEqual([
      { step: "items", field: "supplier_id", lineIndex: undefined },
      { step: "items", field: "product_line", lineIndex: 0 },
      { step: "checkout", field: "paid_now", lineIndex: undefined },
    ]);
    expect(issues[1]?.message).toContain("الصنف رقم 1");
    expect(firstErrorStep({ phoneLines: [], productLines: [], payments: "مجموع طرق الدفع يجب أن يساوي المدفوع الآن" })).toBe("checkout");
    expect(firstErrorStep({ phoneLines: [{ imei: "IMEI ناقص" }], productLines: [] })).toBe("items");
  });

  it("builds edit patch with changed fields only and requires reason", () => {
    expect(buildPurchaseEditPatch({
      isIndividual: false,
      originalSupplierId: 5,
      originalNotes: "قديم",
      supplierId: 5,
      notes: "قديم",
      reason: "  ",
    })).toEqual({ ok: false, error: "سبب التعديل مطلوب (3 أحرف على الأقل)", field: "reason" });

    expect(buildPurchaseEditPatch({
      isIndividual: false,
      originalSupplierId: 5,
      originalNotes: "قديم",
      supplierId: 5,
      notes: "قديم",
      reason: "تصحيح",
    })).toEqual({ ok: false, error: "لا يوجد تغيير", field: "form" });

    // Clearing notes is not sendable because server optionalText treats "" as undefined.
    expect(buildPurchaseEditPatch({
      isIndividual: false,
      originalSupplierId: 5,
      originalNotes: "قديم",
      supplierId: 5,
      notes: "",
      reason: "مسح",
    })).toEqual({ ok: false, error: "لا يوجد تغيير", field: "form" });

    expect(buildPurchaseEditPatch({
      isIndividual: false,
      originalSupplierId: 5,
      originalNotes: "قديم",
      supplierId: 7,
      notes: "جديد",
      reason: "تعديل مورد",
    })).toEqual({ ok: true, body: { supplier_id: 7, notes: "جديد", reason: "تعديل مورد" }, changed: ["supplier_id", "notes"] });

    // Individual: no supplier_id in patch.
    expect(buildPurchaseEditPatch({
      isIndividual: true,
      originalSupplierId: null,
      originalNotes: null,
      supplierId: 9,
      notes: "ملاحظة",
      reason: "سبب",
    })).toEqual({ ok: true, body: { notes: "ملاحظة", reason: "سبب" }, changed: ["notes"] });
  });

  it("builds purchase return body with returnable_qty bounds and no duplicates", () => {
    const lines = [
      { id: 10, product_name: "كفر", phone_brand: null, phone_model: null, imei: null, qty: 5, unit_cost: 1000, returnable_qty: 2, phone_status: null, phone_id: null },
      { id: 11, product_name: null, phone_brand: "Samsung", phone_model: "A15", imei: "123", qty: 1, unit_cost: 5000, returnable_qty: 1, phone_status: "in_stock", phone_id: 77 },
    ];

    const ok = buildPurchaseReturnBody({
      purchaseInvoiceId: 3,
      returnDate: "2026-12-12",
      reason: " ",
      requestId: "req-1",
      lines,
      quantities: { 10: 2, 11: 0 },
    });
    expect(ok).toEqual({
      ok: true,
      body: { purchase_invoice_id: 3, return_date: "2026-12-12", items: [{ purchase_item_id: 10, qty: 2 }], request_id: "req-1" },
    });

    const over = buildPurchaseReturnBody({
      purchaseInvoiceId: 3,
      returnDate: "2026-12-12",
      reason: "",
      requestId: "req-1",
      lines,
      quantities: { 10: 3 },
    });
    expect(over.ok).toBe(false);

    const dup = buildPurchaseReturnBody({
      purchaseInvoiceId: 3,
      returnDate: "2026-12-12",
      reason: "",
      requestId: "req-1",
      lines: [lines[0]!, lines[0]!],
      quantities: { 10: 1 },
    });
    expect(dup).toEqual({ ok: false, error: "لا يمكن تكرار نفس الصنف في المرتجع", field: "item.10" });

    expect(buildPurchaseReturnBody({
      purchaseInvoiceId: 3,
      returnDate: "2026-12-12",
      reason: "",
      requestId: "req-1",
      lines,
      quantities: { 10: 0, 11: 0 },
    })).toEqual({ ok: false, error: "اختار صنفًا واحدًا على الأقل للإرجاع", field: "form" });
  });

  it("uses shared computeInvoiceTotals for tax rounding cases (no diff)", () => {
    // Evidence: shared export comes from packages/shared/src/index.ts:10 (export * from "./tax")
    // and implementation in packages/shared/src/tax.ts:21 (computeInvoiceTotals).
    const rateBp = 1400;
    for (const amount of [1, 33, 4999, 12345]) {
      const shared = computeInvoiceTotals([amount], 0, { enabled: true, rateBp });
      const localFormula = { subtotal: amount, tax: Math.round((amount * rateBp) / 10000), total: amount + Math.round((amount * rateBp) / 10000) };
      expect(shared.subtotal).toBe(localFormula.subtotal);
      expect(shared.tax).toBe(localFormula.tax);
      expect(shared.total).toBe(localFormula.total);
    }
  });

  it("compareSavedPurchase allows <=1 piaster total diff but flags larger mismatch", () => {
    expect(compareSavedPurchase({ total: 101, items: [{}, {}] }, { total: 100, itemCount: 2 })).toEqual({ mismatch: false, message: null });
    expect(compareSavedPurchase({ total: 102, items: [{}, {}] }, { total: 100, itemCount: 2 }).mismatch).toBe(true);
    expect(compareSavedPurchase({ total: 100, items: [{}] }, { total: 100, itemCount: 2 }).mismatch).toBe(true);
  });

  it("validates attachment delete reason and unavailable return reasons", () => {
    expect(validateAttachmentDeleteReason("")).toBe("سبب الحذف مطلوب (3 أحرف على الأقل)");
    expect(validateAttachmentDeleteReason("تمام")).toBeNull();
    expect(returnableUnavailableReason({ returnable_qty: 0, phone_status: "sold", phone_id: 1 })).toBe("الهاتف مش في المخزون");
    expect(returnableUnavailableReason({ returnable_qty: 0, phone_status: null, phone_id: null })).toBe("الكمية اتباعت");
    expect(returnableUnavailableReason({ returnable_qty: 1, phone_status: "in_stock", phone_id: 1 })).toBeNull();
  });

  it("normalizes IMEI input and merges phone images by IMEI", () => {
    expect(normalizeImeiInput("٤٩٠١٥٤٢٠٣٢٣٧٥١٨")).toBe("490154203237518");
    const merged = mergePhoneImagesByImei(
      [{ phone_id: 9, imei: "490154203237518" }],
      [phoneLine({ images: [{ uri: "file://a.jpg", name: "a.jpg", type: "image/jpeg" }] })],
    );
    expect(merged).toEqual([{ phoneId: 9, imei: "490154203237518", images: [{ uri: "file://a.jpg", name: "a.jpg", type: "image/jpeg" }] }]);
  });
});
