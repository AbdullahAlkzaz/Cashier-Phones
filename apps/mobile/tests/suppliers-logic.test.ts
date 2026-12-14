import { describe, expect, it } from "vitest";
import {
  buildSupplierCreateBody,
  buildSupplierStatusBody,
  buildSupplierUpdateBody,
  canSeeSupplierBalance,
  canShowSupplierStatusAction,
  filterSupplierOptions,
  hasSupplierFormErrors,
  isSupplierFormDirty,
  normalizeSupplierListResponse,
  normalizeSupplierPhoneInput,
  normalizeSupplierSearch,
  parseSupplierCategories,
  shouldShowLoadedSupplierOwedTotal,
  supplierActiveChip,
  supplierBalanceLabel,
  supplierDeactivationBalanceWarning,
  supplierFormValuesFromRow,
  supplierIsActive,
  supplierStatusAction,
  supplierStatusActionLabel,
  supplierStatusActionTone,
  toggleSupplierCategory,
  toSupplierOption,
  validateSupplierForm,
} from "../src/suppliers/logic";
import {
  buildSupplierPaymentBody,
  buildSupplierScheduleCancelBody,
  buildSupplierScheduleCreateBody,
  buildSupplierSchedulePostponeBody,
  buildSupplierScheduleUpdateBody,
  canShowSupplierPayAction,
  canShowSupplierScheduleManageAction,
  isSupplierPaymentPlanMismatch,
  resolveSupplierDetailTab,
  supplierPayDisabledReason,
  supplierPaymentErrorMessage,
  supplierScheduleStatusLabel,
  supplierStatementStatusLabel,
  supplierStatementTypeLabel,
  visibleSupplierDetailTabs,
  visibleStatementLines,
} from "../src/suppliers/logic";
import {
  cairoIsoDate,
  createSupplierPaymentKeys,
  isCommittedSupplierPaymentResponse,
  normalizeDateInput,
  resolveSupplierStatementDateRange,
  rotateSupplierPaymentKeysAfterMismatch,
  rotateSupplierPaymentKeysAfterSuccess,
  validateSupplierStatementDateRange,
} from "../src/suppliers/logic";

describe("normalizeSupplierListResponse", () => {
  it("reads the real server shape: a plain array", () => {
    const raw = [
      { id: 1, name: "أحمد", phone: "0100", is_active: 1, balance: 5000 },
      { id: 2, name: "محمد", phone: null, is_active: 1, balance: 0 },
    ];
    const rows = normalizeSupplierListResponse(raw);
    expect(rows.map((r) => r.id)).toEqual([1, 2]);
    expect(rows[0]?.name).toBe("أحمد");
    expect(rows[0]?.phone).toBe("0100");
  });

  it("also accepts a defensive {items:[]} shape without dropping data", () => {
    const raw = { items: [{ id: 7, name: "س", phone: null, is_active: 1 }], total: 1 };
    const rows = normalizeSupplierListResponse(raw);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(7);
  });

  it("returns empty array for unexpected shapes (no throw)", () => {
    expect(normalizeSupplierListResponse(null)).toEqual([]);
    expect(normalizeSupplierListResponse(undefined)).toEqual([]);
    expect(normalizeSupplierListResponse({})).toEqual([]);
    expect(normalizeSupplierListResponse("oops")).toEqual([]);
  });

  it("skips malformed rows", () => {
    const raw = [
      { id: 0, name: "bad" },
      { id: 3, name: "" },
      { id: 4, name: "كويس" },
      null,
      5,
    ];
    const rows = normalizeSupplierListResponse(raw);
    expect(rows.map((r) => r.id)).toEqual([4]);
  });

  it("maps to supplier options for the picker", () => {
    const rows = normalizeSupplierListResponse([{ id: 9, name: "مورد", is_active: 1 }]);
    expect(rows.map(toSupplierOption)).toEqual([{ id: 9, name: "مورد" }]);
  });
});

describe("supplierBalanceLabel", () => {
  it("المحل مدين للمورد (رصيد موجب) => باقي له بالأحمر مثل الديسكتوب payable", () => {
    // Desktop evidence: SuppliersPage.tsx:545/609-610 label "باقي له" and tone payable(red) when balance>0;
    // SupplierDetails.tsx:1042-1044 "باقي له" tone="payable" for remainingTotal>0.
    expect(supplierBalanceLabel(40000)).toEqual({ text: "باقي له", tone: "red", amount: 40000 });
  });

  it("المورد مدين للمحل (رصيد سالب) => باقي عليه بالأخضر", () => {
    // Desktop shows success/green for non-positive balance (SuppliersPage.tsx:610 else success).
    expect(supplierBalanceLabel(-2500)).toEqual({ text: "باقي عليه", tone: "green", amount: 2500 });
  });

  it("labels zero as no balance (muted)", () => {
    expect(supplierBalanceLabel(0)).toEqual({ text: "مفيش رصيد", tone: "muted", amount: 0 });
  });

  it("falls back safely for bad input", () => {
    expect(supplierBalanceLabel(undefined)).toEqual({ text: "مفيش رصيد", tone: "muted", amount: 0 });
    expect(supplierBalanceLabel(NaN)).toEqual({ text: "مفيش رصيد", tone: "muted", amount: 0 });
  });
});

describe("canSeeSupplierBalance", () => {
  it("only when tab.suppliers.account is granted", () => {
    expect(canSeeSupplierBalance(true)).toBe(true);
    expect(canSeeSupplierBalance(false)).toBe(false);
  });
});

describe("normalizeSupplierSearch", () => {
  it("normalizes Arabic-Indic digits and trims", () => {
    expect(normalizeSupplierSearch("  ٠١٠٠  ")).toBe("0100");
  });

  it("caps length", () => {
    expect(normalizeSupplierSearch("a".repeat(200), 120).length).toBe(120);
  });
});

describe("filterSupplierOptions", () => {
  it("matches by normalized name", () => {
    const options = [
      { id: 1, name: "أحمد" },
      { id: 2, name: "محمد" },
    ];
    expect(filterSupplierOptions(options, "أحم").map((o) => o.id)).toEqual([1]);
    expect(filterSupplierOptions(options, "")).toHaveLength(2);
  });
});

describe("supplier form payloads", () => {
  it("builds create payload with all supported fields and trims/normalizes", () => {
    const body = buildSupplierCreateBody({
      name: "  مورد  ",
      phone: "٠١٠٠١٢٣٤٥٦٧",
      address: "  القاهرة  ",
      business: "  إكسسوارات  ",
      notes: "  ملاحظة  ",
      categories: ["phones", "accessories"],
    });
    expect(body).toEqual({
      name: "مورد",
      phone: "01001234567",
      address: "القاهرة",
      business: "إكسسوارات",
      notes: "ملاحظة",
      categories: ["phones", "accessories"],
    });
  });

  it("omits empty optional fields on create (optionalText => undefined)", () => {
    const body = buildSupplierCreateBody({
      name: "مورد",
      phone: "",
      address: " ",
      business: "",
      notes: "",
      categories: [],
    });
    expect(body).toEqual({ name: "مورد" });
  });

  it("builds update payload with changed fields only; clearable fields can be cleared", () => {
    const original = {
      name: "مورد",
      phone: "0100",
      address: "عنوان",
      business: "نشاط",
      notes: "ملاحظة",
      categories: ["phones" as const],
    };
    const body = buildSupplierUpdateBody(
      { ...original, phone: "", business: "", categories: ["parts"] },
      original,
    );
    // update schema uses clearableText for phone/business (empty string is allowed) so clearing is possible on update.
    expect(body).toEqual({ phone: "", business: "", categories: ["parts"] });
  });

  it("returns empty patch when nothing changed", () => {
    const original = supplierFormValuesFromRow({
      id: 1, name: "مورد", phone: "0100", address: null, business: null, notes: null, categories: "phones,parts", is_active: 1,
    });
    const body = buildSupplierUpdateBody(original, original);
    expect(body).toEqual({});
    expect(isSupplierFormDirty(original, original)).toBe(false);
  });

  it("normalizes Arabic digits in phone and drops unknown categories", () => {
    expect(normalizeSupplierPhoneInput("٠١٠-١٢٣")).toBe("010123");
    expect(parseSupplierCategories("phones,unknown,parts,phones")).toEqual(["phones", "parts"]);
    expect(toggleSupplierCategory(["phones"], "phones")).toEqual([]);
    expect(toggleSupplierCategory(["phones"], "parts")).toEqual(["phones", "parts"]);
  });
});

describe("supplier status action (phase A)", () => {
  it("builds status body and trims optional reason (max 300)", () => {
    expect(buildSupplierStatusBody(false, "")).toEqual({ is_active: false });
    expect(buildSupplierStatusBody(true, "  سبب  ")).toEqual({ is_active: true, reason: "سبب" });
    expect(buildSupplierStatusBody(false, "x".repeat(350))).toEqual({ is_active: false, reason: "x".repeat(300) });
  });

  it("maps active/inactive to action label/tone with safe fallback", () => {
    expect(supplierStatusAction(true)).toBe("deactivate");
    expect(supplierStatusAction(false)).toBe("activate");
    expect(supplierStatusActionLabel("deactivate")).toBe("تعطيل المورد");
    expect(supplierStatusActionLabel("activate")).toBe("إعادة تفعيل المورد");
    expect(supplierStatusActionTone("deactivate")).toBe("destructive");
    expect(supplierStatusActionTone("activate")).toBe("secondary");
    // unknown action falls back to deactivate label/tone (safe default)
    expect(supplierStatusActionLabel("x" as any)).toBe("تعطيل المورد");
    expect(supplierStatusActionTone("x" as any)).toBe("destructive");
  });

  it("returns active chip/badge with canceled tone for inactive", () => {
    expect(supplierActiveChip(true)).toEqual({ label: "نشط", tone: "available" });
    expect(supplierActiveChip(false)).toEqual({ label: "غير نشط", tone: "canceled" });
    expect(supplierIsActive({ is_active: 1 })).toBe(true);
    expect(supplierIsActive({ is_active: 0 })).toBe(false);
    expect(supplierIsActive({ is_active: true })).toBe(true);
    expect(supplierIsActive(null)).toBe(false);
  });

  it("shows status action only when user can manage suppliers", () => {
    expect(canShowSupplierStatusAction(true)).toBe(true);
    expect(canShowSupplierStatusAction(false)).toBe(false);
  });
});

describe("supplier deactivation balance warning", () => {
  it("shows warning with usual balance label only when user can see balance and balance != 0", () => {
    expect(supplierDeactivationBalanceWarning(40000, true)).toContain("عليه رصيد: باقي له");
    expect(supplierDeactivationBalanceWarning(40000, true)).toContain("ج.م");
    expect(supplierDeactivationBalanceWarning(-15000, true)).toContain("باقي عليه");
    expect(supplierDeactivationBalanceWarning(0, true)).toBeNull();
    expect(supplierDeactivationBalanceWarning(40000, false)).toBeNull();
    expect(supplierDeactivationBalanceWarning(null, true)).toBeNull();
  });
});

describe("shouldShowLoadedSupplierOwedTotal", () => {
  it("hides amount when search/filter not active/count cap reached", () => {
    expect(shouldShowLoadedSupplierOwedTotal({ search: "", status: "active", count: 10 })).toBe(true);
    expect(shouldShowLoadedSupplierOwedTotal({ search: "ali", status: "active", count: 10 })).toBe(false);
    expect(shouldShowLoadedSupplierOwedTotal({ search: "", status: "inactive", count: 10 })).toBe(false);
    expect(shouldShowLoadedSupplierOwedTotal({ search: "", status: "all", count: 10 })).toBe(false);
    expect(shouldShowLoadedSupplierOwedTotal({ search: "", status: "active", count: 200 })).toBe(false);
    expect(shouldShowLoadedSupplierOwedTotal({ search: "", status: "active", count: 199 })).toBe(true);
  });
});

describe("validateSupplierForm", () => {
  it("requires name", () => {
    const errors = validateSupplierForm({ name: "  ", phone: "", address: "", business: "", notes: "", categories: [] });
    expect(errors.name).toBeTruthy();
    expect(hasSupplierFormErrors(errors)).toBe(true);
  });

  it("accepts a minimal valid form", () => {
    const errors = validateSupplierForm({ name: "مورد جديد", phone: "0100", address: "", business: "", notes: "", categories: [] });
    expect(hasSupplierFormErrors(errors)).toBe(false);
  });

  it("caps phone to schema max length (40) during normalization", () => {
    expect(normalizeSupplierPhoneInput("1".repeat(41)).length).toBe(40);
    const errors = validateSupplierForm({ name: "س", phone: "1".repeat(41), address: "", business: "", notes: "", categories: [] });
    expect(errors.phone).toBeFalsy();
  });
});

describe("supplier detail tabs and actions (phase C)", () => {
  it("shows tabs by permissions and falls back when hidden", () => {
    const can = (p: string) => ["tab.suppliers.purchases", "tab.suppliers.account"].includes(p);
    expect(visibleSupplierDetailTabs(can)).toEqual(["invoices", "statement"]);
    expect(resolveSupplierDetailTab("schedule", visibleSupplierDetailTabs(can))).toBe("invoices");
    expect(resolveSupplierDetailTab("statement", visibleSupplierDetailTabs(can))).toBe("statement");

    const canPayOnly = (p: string) => p === "action.supplier.pay";
    expect(visibleSupplierDetailTabs(canPayOnly)).toEqual(["schedule"]);
  });

  it("shows pay/manage actions by permission + row status + supplier active", () => {
    expect(canShowSupplierPayAction(true, "scheduled", true)).toBe(true);
    expect(canShowSupplierPayAction(true, "scheduled", false)).toBe(false);
    expect(canShowSupplierPayAction(false, "scheduled", true)).toBe(false);
    expect(canShowSupplierPayAction(true, "paid", true)).toBe(false);
    expect(canShowSupplierScheduleManageAction(true, "scheduled")).toBe(true);
    expect(canShowSupplierScheduleManageAction(true, "paid")).toBe(false);
    expect(supplierPayDisabledReason(false)).toBe("فعّل المورد أولًا");
    expect(supplierPayDisabledReason(true)).toBeNull();
  });

  it("maps statuses/types with safe fallbacks", () => {
    expect(supplierScheduleStatusLabel("scheduled")).toEqual({ label: "مجدول", tone: "scheduled" });
    expect(supplierScheduleStatusLabel("paid").label).toBe("مسدد");
    expect(supplierScheduleStatusLabel("cancelled").label).toBe("ملغي");
    expect(supplierScheduleStatusLabel("unknown" as any).label).toBe("مجدول");
    expect(supplierStatementStatusLabel("unpaid").label).toBe("غير مسددة");
    expect(supplierStatementTypeLabel("purchase")).toBe("فاتورة شراء");
    expect(supplierStatementTypeLabel("return")).toBe("مرتجع");
  });

  it("builds payment/schedule request bodies", () => {
    expect(buildSupplierPaymentBody({ amount: 5000, methodCode: "drawer_shop", note: "  hi ", dryRun: true, scheduleId: 9 })).toEqual({
      amount: 5000,
      payments: [{ account: "drawer_shop", amount: 5000 }],
      note: "hi",
      dry_run: true,
      schedule_id: 9,
    });
    expect(buildSupplierPaymentBody({ amount: 1000, methodCode: "drawer_shop" })).toEqual({
      amount: 1000,
      payments: [{ account: "drawer_shop", amount: 1000 }],
    });
    expect(buildSupplierScheduleCreateBody({ due_date: "2026-12-20", amount: 2000, note: "" })).toEqual({ due_date: "2026-12-20", amount: 2000 });
    expect(buildSupplierScheduleUpdateBody({ due_date: "2026-12-21", amount: 3000, note: "n" })).toEqual({ due_date: "2026-12-21", amount: 3000, note: "n" });
    expect(buildSupplierSchedulePostponeBody({ due_date: "2026-12-22", reason: "  سبب " })).toEqual({ due_date: "2026-12-22", reason: "سبب" });
    expect(buildSupplierScheduleCancelBody({ reason: "" })).toEqual({});
  });

  it("handles payment plan mismatch and supplier messages", () => {
    expect(isSupplierPaymentPlanMismatch({ code: "SUPPLIER_PAYMENT_PLAN_MISMATCH" })).toBe(true);
    expect(isSupplierPaymentPlanMismatch({ code: "OTHER" })).toBe(false);
    expect(supplierPaymentErrorMessage({ code: "SUPPLIER_INACTIVE", messageAr: "x" })).toContain("غير نشط");
    expect(supplierPaymentErrorMessage({ code: "SUPPLIER_DEBT_EXCEEDED", messageAr: "المبلغ أكبر من الباقي" })).toBe("المبلغ أكبر من الباقي");
  });

  it("shows statement lines progressively without fake pagination", () => {
    expect(visibleStatementLines([1, 2, 3, 4, 5], 2)).toEqual([1, 2]);
    expect(visibleStatementLines([1, 2], 10)).toEqual([1, 2]);
  });
});

describe("supplier payment idempotency keys and response guard", () => {
  it("preview and commit keys are always different and stable for same attempt", () => {
    let n = 0;
    const make = () => `k${++n}`;
    const keys = createSupplierPaymentKeys(make);
    expect(keys.previewKey).toBe("preview-k1");
    expect(keys.commitKey).toBe("commit-k2");
    expect(keys.previewKey).not.toBe(keys.commitKey);
    // stable same attempt means caller keeps keys.commitKey; rotation creates new ones
    const mismatch = rotateSupplierPaymentKeysAfterMismatch(make);
    expect(mismatch.commitKey).not.toBe(keys.commitKey);
    expect(mismatch.previewKey).not.toBe(keys.previewKey);
    const success = rotateSupplierPaymentKeysAfterSuccess(make);
    expect(success.commitKey).not.toBe(mismatch.commitKey);
  });

  it("accepts only committed (non-dry-run) payment response with transaction_id", () => {
    expect(isCommittedSupplierPaymentResponse({ dry_run: false, transaction_id: 55, allocations: [] })).toBe(true);
    expect(isCommittedSupplierPaymentResponse({ dry_run: true, allocations: [] })).toBe(false);
    expect(isCommittedSupplierPaymentResponse({ dry_run: false })).toBe(false);
    expect(isCommittedSupplierPaymentResponse({ allocations: [] })).toBe(false);
    expect(isCommittedSupplierPaymentResponse(null)).toBe(false);
  });
});

describe("supplier statement date presets (Cairo)", () => {
  it("computes Cairo date and ranges", () => {
    const now = new Date("2026-12-12T22:30:00Z"); // Cairo is +02/+03 depending; but we only assert format/range logic
    const today = cairoIsoDate(now);
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(resolveSupplierStatementDateRange("all", now)).toEqual({});
    expect(resolveSupplierStatementDateRange("today", now)).toEqual({ date_from: today, date_to: today });
    const last7 = resolveSupplierStatementDateRange("last7", now);
    expect(last7.date_to).toBe(today);
    const month = resolveSupplierStatementDateRange("month", now);
    expect(month.date_from).toBe(`${today.slice(0, 7)}-01`);
    expect(month.date_to).toBe(today);
  });

  it("normalizes arabic digits and validates range", () => {
    expect(normalizeDateInput("٢٠٢٦-١٢-٠١")).toBe("2026-12-01");
    expect(validateSupplierStatementDateRange({ date_from: "2026-12-01", date_to: "2026-12-31" })).toBeNull();
    expect(validateSupplierStatementDateRange({ date_from: "2026-99-01", date_to: "" })).toBe("تاريخ البداية غير صحيح");
    expect(validateSupplierStatementDateRange({ date_from: "2026-12-31", date_to: "2026-12-01" })).toBe("تاريخ البداية بعد تاريخ النهاية");
  });
});
