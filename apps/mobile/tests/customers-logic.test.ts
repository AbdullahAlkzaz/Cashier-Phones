import { describe, expect, it } from "vitest";
import {
  buildCustomerCreateBody,
  buildCustomerListQuery,
  buildCustomerStatusBody,
  buildCustomerUpdateBody,
  buildCustomerInfoRows,
  buildStatementQuery,
  canShowCustomerManageActions,
  canShowEditAction,
  canShowStatement,
  canShowStatusAction,
  customerBalanceChip,
  customerDocumentLabel,
  customerFormValuesFromRow,
  customerHeroBalance,
  customerLineLabel,
  customerStatusActionLabel,
  countLabel,
  displayPhone,
  filterStatementLines,
  formatCustomerSecondary,
  IDEMPOTENCY_HEADER,
  allowedCollectionPaymentMethods,
  allocationsToExpected,
  buildCollectionCommitBody,
  buildCollectionDryRunBody,
  buildOpeningBalanceBody,
  canShowCollectAction,
  canShowOpeningAction,
  CUSTOMER_COLLECTION_UNIT,
  collectionPaymentsTotal,
  collectionPreviewKey,
  idempotencyFailureAction,
  isCollectionPreviewStale,
  nextCollectionIdempotencyKey,
  normalizeCollectionPayments,
  validateCollectionAmount,
  validateCollectionPayments,
  isCustomerFormDirty,
  lineMethod,
  lineTitle,
  normalizeCustomerListResponse,
  normalizeCustomerPhoneInput,
  normalizeCustomerSearch,
  statementRowView,
  validateCustomerForm,
  visibleStatementRows,
} from "../src/customers/logic";

describe("customers logic", () => {
  it("normalizes list response and drops bad rows", () => {
    const out = normalizeCustomerListResponse({
      items: [
        {
          id: 1,
          name: "أحمد",
          phone: "0100",
          notes: null,
          is_active: 1,
          credit_limit: 50000,
          remaining: 1200,
          oldest_doc_date: "2026-01-01",
          document_count: 2,
        },
        { id: 0, name: "bad" },
        { id: 2, name: "" },
        null,
        "x",
      ],
      page: 1,
      page_size: 20,
      total: 9,
    });
    expect(out.total).toBe(9);
    expect(out.items).toHaveLength(1);
    expect(out.items[0]).toMatchObject({
      id: 1,
      name: "أحمد",
      phone: "0100",
      credit_limit: 50000,
      remaining: 1200,
      document_count: 2,
      is_active: 1,
    });
  });

  it("accepts a plain array response shape", () => {
    const out = normalizeCustomerListResponse([{ id: 3, name: "س", phone: null, credit_limit: null, remaining: 0 }]);
    expect(out.total).toBe(1);
    expect(out.items[0]?.id).toBe(3);
  });

  it("maps balance to chip label/tone (evidence: CustomersPage.tsx:479/527, CustomerDetails.tsx:313-315)", () => {
    expect(customerBalanceChip(2500)).toEqual({ label: "باقي عليه", tone: "debt", amount: 2500 });
    expect(customerBalanceChip(0)).toEqual({ label: "مفيش رصيد", tone: "muted", amount: 0 });
    expect(customerBalanceChip(-700)).toEqual({ label: "له", tone: "credit", amount: 700 });
    expect(customerBalanceChip(undefined)).toEqual({ label: "مفيش رصيد", tone: "muted", amount: 0 });
  });

  it("formats secondary row text with LTR phone and credit limit note", () => {
    expect(formatCustomerSecondary({ phone: "01001234567", credit_limit: null })).toContain("بدون حد للدين");
    expect(formatCustomerSecondary({ phone: "01001234567", credit_limit: null })).toContain("01001234567");
    expect(formatCustomerSecondary({ phone: null, credit_limit: 0 })).toBe("ممنوع الآجل");
    expect(formatCustomerSecondary({ phone: null, credit_limit: 15000 })).toContain("حد الدين");
  });

  it("builds list query (search/status/due_only/paging)", () => {
    expect(buildCustomerListQuery({ search: " ٠١٠٠ ", filter: "active", page: 2, pageSize: 20 })).toEqual({
      search: "0100",
      status: "active",
      page: 2,
      page_size: 20,
    });
    expect(buildCustomerListQuery({ search: "", filter: "due", page: 1 })).toEqual({
      status: "active",
      due_only: true,
      page: 1,
      page_size: 20,
    });
    expect(buildCustomerListQuery({ search: "أحمد", filter: "inactive", page: 3 })).toEqual({
      search: "أحمد",
      status: "inactive",
      page: 3,
      page_size: 20,
    });
  });

  it("normalizes search (digits + trim + length)", () => {
    expect(normalizeCustomerSearch(" ٠١٢٣٤ ")).toBe("01234");
    expect(normalizeCustomerSearch("a".repeat(200), 10)).toBe("a".repeat(10));
  });

  it("maps statement line type labels with safe fallback", () => {
    expect(customerLineLabel("sale")).toBe("فاتورة بيع");
    expect(customerLineLabel("opening")).toBe("رصيد افتتاحي");
    expect(customerLineLabel("payment")).toBe("دفعة استُلمت");
    expect(customerLineLabel("return")).toBe("مرتجع");
    expect(customerLineLabel("weird_new_type")).toBe("weird_new_type");
    expect(customerLineLabel("")).toBe("حركة");
  });

  it("maps document label with safe fallback to sale invoice", () => {
    expect(customerDocumentLabel("customer_opening")).toBe("رصيد افتتاحي");
    expect(customerDocumentLabel("sales_invoice")).toBe("فاتورة بيع");
    expect(customerDocumentLabel("unknown")).toBe("فاتورة بيع");
  });

  it("builds statement method line (evidence: CustomerDetails.tsx:96-104)", () => {
    expect(lineMethod({ type: "payment", method: "نقدي", refund_amount: 0, debt_reduction: 0 })).toBe("نقدي");
    expect(lineMethod({ type: "return", method: null, refund_amount: 500, debt_reduction: 0 })).toBe("استرداد نقدي");
    expect(lineMethod({ type: "return", method: null, refund_amount: 0, debt_reduction: 300 })).toBe("خصم من الباقي");
    expect(lineMethod({ type: "return", method: null, refund_amount: 0, debt_reduction: 0 })).toBe("—");
    expect(lineMethod({ type: "sale", method: null, refund_amount: 0, debt_reduction: 0 })).toBe("آجل");
    expect(lineMethod({ type: "opening", method: "آجل", refund_amount: 0, debt_reduction: 0 })).toBe("آجل");
  });

  it("builds line title", () => {
    expect(lineTitle({ type: "sale", number: 12 })).toBe("فاتورة بيع #12");
    expect(lineTitle({ type: "opening", number: null })).toBe("رصيد افتتاحي");
  });

  it("filters statement lines by status", () => {
    const lines = [
      { key: "1", date: "2026-01-01", type: "sale", number: 1, amount: 1, balance_after: 1, method: null, status: "paid", recorder: null, note: null },
      { key: "2", date: "2026-01-02", type: "sale", number: 2, amount: 1, balance_after: 2, method: null, status: "unpaid", recorder: null, note: null },
    ] as any;
    expect(filterStatementLines(lines, "all")).toHaveLength(2);
    expect(filterStatementLines(lines, "paid").map((l) => l.key)).toEqual(["1"]);
    expect(filterStatementLines(lines, "unpaid").map((l) => l.key)).toEqual(["2"]);
  });

  it("builds statement query and validates dates", () => {
    expect(buildStatementQuery({ status: "all", dateFrom: "2026-01-01", dateTo: "2026-01-31" })).toEqual({
      status: "all",
      date_from: "2026-01-01",
      date_to: "2026-01-31",
    });
    expect(buildStatementQuery({ status: "paid", dateFrom: "", dateTo: "" })).toEqual({ status: "paid" });
    expect(buildStatementQuery({ status: "all", dateFrom: "2026-02-01", dateTo: "2026-01-01" })).toEqual({
      error: "تاريخ (من) لازم يكون قبل أو يساوي تاريخ (إلى)",
    });
    expect(buildStatementQuery({ status: "all", dateFrom: "01-01-2026", dateTo: "" })).toEqual({
      error: "تاريخ (من) لازم يكون بصيغة YYYY-MM-DD",
    });
  });

  it("hides statement without collect permission", () => {
    expect(canShowStatement(false)).toBe(false);
    expect(canShowStatement(true)).toBe(true);
  });

  it("formats count label", () => {
    expect(countLabel(0)).toBe("لا يوجد عملاء");
    expect(countLabel(1)).toBe("عميل واحد");
    expect(countLabel(2)).toBe("عميلين");
    expect(countLabel(5)).toBe("5 عملاء");
    expect(countLabel(11)).toBe("11 عميل");
  });
});

describe("customers phase 2 form logic", () => {
  it("builds create payload for the 3 credit-limit modes (null/0/>0 piasters)", () => {
    const base = { name: "عميل", phone: "٠١٠٠", notes: "ملاحظة", creditLimitEgp: "" };
    expect(buildCustomerCreateBody({ ...base, creditMode: "unlimited" as const })).toEqual({
      name: "عميل",
      phone: "0100",
      notes: "ملاحظة",
      credit_limit: null,
    });
    expect(buildCustomerCreateBody({ ...base, creditMode: "blocked" as const, creditLimitEgp: "" })).toEqual({
      name: "عميل",
      phone: "0100",
      notes: "ملاحظة",
      credit_limit: 0,
    });
    expect(buildCustomerCreateBody({ ...base, creditMode: "limit" as const, creditLimitEgp: "١٥٠" })).toEqual({
      name: "عميل",
      phone: "0100",
      notes: "ملاحظة",
      credit_limit: 15000,
    });
  });

  it("rejects invalid limit amount (empty/zero) and does not confuse 0 mode with empty field", () => {
    const badEmpty = buildCustomerCreateBody({ name: "ع", phone: "", notes: "", creditMode: "limit" as const, creditLimitEgp: "" });
    expect("error" in badEmpty).toBe(true);
    const badZero = buildCustomerCreateBody({ name: "ع", phone: "", notes: "", creditMode: "limit" as const, creditLimitEgp: "0" });
    expect("error" in badZero).toBe(true);
    const blocked = buildCustomerCreateBody({ name: "ع", phone: "", notes: "", creditMode: "blocked" as const, creditLimitEgp: "" });
    expect("error" in blocked).toBe(false);
    expect((blocked as any).credit_limit).toBe(0);
  });

  it("builds update body with only changed fields and allows clearing phone/notes (clearableText)", () => {
    const original = {
      name: "أحمد",
      phone: "0100",
      notes: "ن",
      creditMode: "unlimited" as const,
      creditLimitEgp: "",
    };
    const unchanged = buildCustomerUpdateBody(original, original);
    expect(unchanged).toEqual({ noChange: true });

    const cleared = buildCustomerUpdateBody(
      { ...original, phone: "", notes: "", creditMode: "limit" as const, creditLimitEgp: "50" },
      original,
    );
    expect(cleared).toEqual({ phone: "", notes: "", credit_limit: 5000 });
  });

  it("validates required name and max lengths", () => {
    const errs = validateCustomerForm({ name: " ", phone: "0100", notes: "x".repeat(501), creditMode: "unlimited", creditLimitEgp: "" });
    expect(errs.name).toBeTruthy();
    expect(errs.notes).toBeTruthy();
    // name too long
    const longName = validateCustomerForm({ name: "ا".repeat(161), phone: "", notes: "", creditMode: "unlimited", creditLimitEgp: "" });
    expect(longName.name).toBeTruthy();
  });

  it("builds status body and exposes manage action conditions", () => {
    expect(buildCustomerStatusBody(false, "سبب")).toEqual({ is_active: false, reason: "سبب" });
    expect(buildCustomerStatusBody(true, "  ")).toEqual({ is_active: true });
    expect(canShowCustomerManageActions(true)).toBe(true);
    expect(canShowCustomerManageActions(false)).toBe(false);
    expect(customerStatusActionLabel(true)).toBe("تعطيل العميل");
    expect(customerStatusActionLabel(false)).toBe("تفعيل العميل");
  });

  it("maps row to form values and detects dirtiness", () => {
    const row = { id: 1, name: "أحمد", phone: "010", notes: null, is_active: 1 as const, credit_limit: 15000, created_at: null, remaining: 0, oldest_doc_date: null, document_count: 0 };
    const values = customerFormValuesFromRow(row);
    expect(values.creditMode).toBe("limit");
    expect(values.creditLimitEgp).toBe("150");
    expect(isCustomerFormDirty(values, values)).toBe(false);
    expect(isCustomerFormDirty({ ...values, name: "أحمد " }, values)).toBe(true);
    expect(normalizeCustomerPhoneInput("٠١٠-١٢")).toBe("01012");
  });
});

describe("customers details presentation", () => {
  it("normalizes phone display to latin digits and hides empty", () => {
    expect(displayPhone("٠١٢٨٤٤٧٩٥٣٢")).toBe("01284479532");
    expect(displayPhone("0125")).toBe("0125");
    expect(displayPhone("  ")).toBeNull();
    expect(displayPhone(null)).toBeNull();
  });

  it("builds hero balance text for remaining/zero/credit", () => {
    expect(customerHeroBalance(2500)).toEqual({ amountLabel: "25.00 ج.م", caption: "باقي عليه", tone: "debt" });
    expect(customerHeroBalance(0)).toEqual({ amountLabel: "مفيش باقي", caption: "", tone: "muted" });
    expect(customerHeroBalance(-700)).toEqual({ amountLabel: "7.00 ج.م", caption: "له رصيد", tone: "credit" });
  });

  it("hides empty info rows and keeps phone LTR", () => {
    const rows = buildCustomerInfoRows({ phone: "٠١٠٠", credit_limit: null, notes: "  " });
    expect(rows.map((r) => r.key)).toEqual(["phone", "credit_limit"]);
    expect(rows[0]).toMatchObject({ value: "0100", ltr: true });
    const withNotes = buildCustomerInfoRows({ phone: null, credit_limit: 0, notes: "ملاحظة" });
    expect(withNotes.map((r) => r.key)).toEqual(["credit_limit", "notes"]);
  });

  it("maps statement rows for all types with clear wording and no minus sign", () => {
    const sale = statementRowView({ key: "s1", date: "2026-01-01", type: "sale", number: 5, amount: 1000, balance_after: 1000, method: null, status: "unpaid", recorder: null, note: null });
    expect(sale.title).toBe("فاتورة بيع #5");
    expect(sale.amountText).toBe("على العميل 10.00 ج.م");
    expect(sale.amountTone).toBe("debt");
    expect(sale.meta).toContain("آجل");

    const payment = statementRowView({ key: "p1", date: "2026-01-02", type: "payment", number: 9, amount: 500, balance_after: 500, method: "نقدي", status: "paid", recorder: null, note: null });
    expect(payment.amountText).toBe("استلمنا 5.00 ج.م");
    expect(payment.amountTone).toBe("credit");
    expect(payment.meta).toContain("نقدي");

    const ret = statementRowView({ key: "r1", date: "2026-01-03", type: "return", number: 2, amount: 200, balance_after: 300, method: null, status: "paid", recorder: null, note: null, refund_amount: 0, debt_reduction: 200 });
    expect(ret.amountText).toBe("مرتجع 2.00 ج.م");
    expect(ret.amountTone).toBe("credit");
    expect(ret.meta).toContain("خصم من الباقي");

    const opening = statementRowView({ key: "o1", date: "2026-01-04", type: "opening", number: 1, amount: 700, balance_after: 1000, method: "آجل", status: "unpaid", recorder: null, note: null });
    expect(opening.amountText).toBe("على العميل 7.00 ج.م");
    expect(opening.amountTone).toBe("debt");
  });

  it("falls back safely for unknown statement type", () => {
    const unknown = statementRowView({ key: "x1", date: "2026-01-05", type: "weird" as any, number: null, amount: 300, balance_after: 300, method: null, status: "paid", recorder: null, note: null });
    expect(unknown.title).toBe("weird");
    expect(unknown.amountText).toBe("3.00 ج.م");
    expect(unknown.amountText).not.toContain("-");
    expect(unknown.amountTone).toBe("muted");
  });

  it("shows last N rows and exposes show-all remaining count", () => {
    const lines = Array.from({ length: 5 }, (_, i) => ({ key: String(i + 1), date: "2026-01-01", type: "sale", number: i + 1, amount: 1, balance_after: i + 1, method: null, status: "unpaid", recorder: null, note: null })) as any;
    const collapsed = visibleStatementRows(lines, false, 3);
    expect(collapsed.hasMore).toBe(true);
    expect(collapsed.remaining).toBe(2);
    expect(collapsed.rows.map((r) => r.key)).toEqual(["3", "4", "5"]);
    const expanded = visibleStatementRows(lines, true, 3);
    expect(expanded.hasMore).toBe(false);
    expect(expanded.rows).toHaveLength(5);
  });

  it("gates edit/status actions by manage permission", () => {
    expect(canShowEditAction(true)).toBe(true);
    expect(canShowEditAction(false)).toBe(false);
    expect(canShowStatusAction(true)).toBe(true);
    expect(canShowStatusAction(false)).toBe(false);
  });
});

describe("customers phase 3 collection/opening logic", () => {

  it("uses the exact server idempotency header name (single shared constant)", () => {
    // Server: apps/server/src/routes/idempotentWrite.ts exports IDEMPOTENCY_HEADER = "x-idempotency-key"
    expect(IDEMPOTENCY_HEADER).toBe("x-idempotency-key");
  });

  it("builds dry-run then commit body with expected_allocations", () => {
    const dry = buildCollectionDryRunBody({
      amountPiasters: 5000,
      payments: [{ account: "cash", amount: 5000 }],
      useManualPayments: true,
      note: "دفعة",
    });
    expect(dry).toEqual({
      amount: 5000,
      dry_run: true,
      note: "دفعة",
      payments: [{ account: "cash", amount: 5000 }],
    });

    const commit = buildCollectionCommitBody({
      amountPiasters: 5000,
      payments: [{ account: "cash", amount: 5000 }],
      useManualPayments: true,
      note: "دفعة",
      expectedAllocations: allocationsToExpected([{ doc_id: 9, doc_type: "sales_invoice", amount: 5000 }]),
    });
    expect(commit).toMatchObject({
      amount: 5000,
      note: "دفعة",
      payments: [{ account: "cash", amount: 5000 }],
      expected_allocations: [{ doc_type: "sales_invoice", doc_id: 9, amount: 5000 }],
    });
    expect((commit as any).dry_run).toBeUndefined();
  });

  it("validates payment sum equals amount and rejects bad splits", () => {
    expect(validateCollectionPayments({ amountPiasters: 5000, payments: [], useManualPayments: true })).toBeTruthy();
    expect(validateCollectionPayments({ amountPiasters: 5000, payments: [{ account: "cash", amount: 2000 }], useManualPayments: true })).toBeTruthy();
    expect(validateCollectionPayments({ amountPiasters: 5000, payments: [{ account: "cash", amount: 3000 }, { account: "wallet1", amount: 2000 }], useManualPayments: true })).toBeNull();
    // drawer default (no manual payments) is allowed
    expect(validateCollectionPayments({ amountPiasters: 5000, payments: [], useManualPayments: false })).toBeNull();
    expect(collectionPaymentsTotal(normalizeCollectionPayments([{ account: "cash", amount: 10.2 }, { account: "x", amount: null }]))).toBe(10);
  });

  it("enforces amount bounds (>0 and <= remaining)", () => {
    expect(validateCollectionAmount(null, 1000)).toBeTruthy();
    expect(validateCollectionAmount(0, 1000)).toBeTruthy();
    expect(validateCollectionAmount(-1, 1000)).toBeTruthy();
    expect(validateCollectionAmount(1001, 1000)).toBeTruthy();
    expect(validateCollectionAmount(1000, 1000)).toBeNull();
    expect(validateCollectionAmount(500, 1000)).toBeNull();
  });

  it("invalidates preview when amount/methods/note change", () => {
    const base = { amountPiasters: 5000, note: "", useManualPayments: true, payments: [{ account: "cash", amount: 5000 }] };
    const key = collectionPreviewKey(base);
    expect(isCollectionPreviewStale({ previewKey: key, current: base })).toBe(false);
    expect(isCollectionPreviewStale({ previewKey: key, current: { ...base, amountPiasters: 4000 } })).toBe(true);
    expect(isCollectionPreviewStale({ previewKey: key, current: { ...base, note: "x" } })).toBe(true);
    expect(isCollectionPreviewStale({ previewKey: key, current: { ...base, payments: [{ account: "wallet", amount: 5000 }] } })).toBe(true);
    expect(isCollectionPreviewStale({ previewKey: null, current: base })).toBe(true);
  });

  it("handles idempotency key lifecycle (evidence: idempotentWrite.ts)", () => {
    const k = "k1";
    // same-body network retry keeps key
    expect(nextCollectionIdempotencyKey(k, "network_retry_same_body", () => "k2")).toBe("k1");
    expect(idempotencyFailureAction("network_retry_same_body")).toBe("keep_same_key");
    // body/plan changed or mismatch or success => new key
    expect(nextCollectionIdempotencyKey(k, "plan_mismatch", () => "k2")).toBe("k2");
    expect(nextCollectionIdempotencyKey(k, "body_changed", () => "k3")).toBe("k3");
    expect(nextCollectionIdempotencyKey(k, "success", () => "k4")).toBe("k4");
    expect(nextCollectionIdempotencyKey(k, "new_screen", () => "k5")).toBe("k5");
    expect(idempotencyFailureAction("plan_mismatch")).toBe("new_key");
    expect(idempotencyFailureAction("body_changed")).toBe("new_key");
    expect(idempotencyFailureAction("success")).toBe("new_key");
  });

  it("builds opening balance body and validates", () => {
    expect(buildOpeningBalanceBody({ openingDate: "2026-05-13", amountPiasters: 15000, note: "قديم" })).toEqual({
      opening_date: "2026-05-13",
      total: 15000,
      notes: "قديم",
    });
    expect(buildOpeningBalanceBody({ openingDate: "13-05-2026", amountPiasters: 15000, note: "" })).toEqual({ error: "التاريخ لازم يكون بصيغة YYYY-MM-DD" });
    expect(buildOpeningBalanceBody({ openingDate: "2026-05-13", amountPiasters: 0, note: "" })).toEqual({ error: "أدخل مبلغًا صحيحًا أكبر من صفر" });
  });

  it("gates collect/opening buttons by permission/state", () => {
    expect(canShowCollectAction(true, 100)).toBe(true);
    expect(canShowCollectAction(true, 0)).toBe(false);
    expect(canShowCollectAction(false, 100)).toBe(false);
    expect(canShowOpeningAction({ canManage: true, isActive: true, openingsTotal: 0 })).toBe(true);
    expect(canShowOpeningAction({ canManage: true, isActive: true, openingsTotal: null })).toBe(true); // unknown => show, server enforces
    expect(canShowOpeningAction({ canManage: true, isActive: true, openingsTotal: 500 })).toBe(false);
    expect(canShowOpeningAction({ canManage: true, isActive: false, openingsTotal: 0 })).toBe(false);
    expect(canShowOpeningAction({ canManage: false, isActive: true, openingsTotal: 0 })).toBe(false);
  });

  it("uses the same payment-methods unit as sales and excludes main/service cash", () => {
    // Sales checkout: apps/mobile/src/sales/SaleCheckout.tsx uses listPaymentMethods("shop")
    expect(CUSTOMER_COLLECTION_UNIT).toBe("shop");
    const methods = [
      { code: "shop", type: "cash", name: "درج المحل" },
      { code: "main", type: "cash", name: "الخزنة الرئيسية" },
      { code: "service", type: "cash", name: "صندوق الخدمة" },
      { code: "wallet1", type: "wallet", name: "محفظة" },
      { code: "insta1", type: "instapay", name: "إنستا باي" },
      { code: "repair", type: "cash", name: "درج الصيانة" },
    ];
    const allowed = allowedCollectionPaymentMethods(methods, "shop");
    expect(allowed.map((m) => m.code)).toEqual(["shop", "wallet1", "insta1"]);
  });
});
