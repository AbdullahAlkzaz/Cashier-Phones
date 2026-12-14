import { formatEGP } from "@cashier/shared";
import { toLatinDigits } from "../repairs/logic";

export type SupplierListRow = {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  business: string | null;
  notes: string | null;
  categories: string | null;
  is_active: number | boolean;
  balance?: number;
  next_due_date?: string | null;
  is_overdue?: number;
  last_purchase_at?: string | null;
  unpaid_invoices_count?: number;
};

export type SupplierOption = { id: number; name: string };

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function readString(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function readNumber(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function normalizeOne(raw: unknown): SupplierListRow | null {
  const r = asRecord(raw);
  if (!r) return null;
  const id = readNumber(r.id);
  const name = readString(r.name)?.trim();
  if (typeof id !== "number" || !Number.isInteger(id) || id <= 0 || !name) return null;
  const isActive = r.is_active;
  return {
    id,
    name,
    phone: readString(r.phone),
    address: readString(r.address),
    business: readString(r.business),
    notes: readString(r.notes),
    categories: readString(r.categories),
    is_active: isActive === true || isActive === 1 ? 1 : 0,
    ...(readNumber(r.balance) !== undefined ? { balance: readNumber(r.balance) } : {}),
    next_due_date: readString(r.next_due_date),
    is_overdue: readNumber(r.is_overdue),
    last_purchase_at: readString(r.last_purchase_at),
    unpaid_invoices_count: readNumber(r.unpaid_invoices_count),
  };
}

/**
 * Server GET /suppliers returns a plain array (SupplierRow[]).
 * Some callers wrongly assumed {items:[]}; accept both so a shape mismatch
 * never silently drops real suppliers.
 */
export function normalizeSupplierListResponse(raw: unknown): SupplierListRow[] {
  const arr = Array.isArray(raw)
    ? raw
    : Array.isArray(asRecord(raw)?.items)
      ? ((asRecord(raw)?.items as unknown[]) ?? [])
      : [];
  const out: SupplierListRow[] = [];
  for (const item of arr) {
    const row = normalizeOne(item);
    if (row) out.push(row);
  }
  return out;
}

export function toSupplierOption(row: Pick<SupplierListRow, "id" | "name">): SupplierOption {
  return { id: row.id, name: row.name };
}

export type BalanceTone = "green" | "red" | "muted";

export function supplierBalanceLabel(balancePiasters: unknown): {
  text: string;
  tone: BalanceTone;
  amount: number;
} {
  const amount =
    typeof balancePiasters === "number" && Number.isFinite(balancePiasters)
      ? Math.round(balancePiasters)
      : 0;
  if (amount > 0) {
    // منظور الرصيد هنا: المحل مدين للمورد (الرصيد موجب) => "باقي له" ويظهر أحمر (payable).
    // Desktop evidence: SuppliersPage.tsx:545/609-610 label "باقي له" + tone payable(red) when balance>0;
    // SupplierDetails.tsx:1042-1044 "باقي له" tone="payable" for remainingTotal>0.
    // ملاحظة: لا تخلط مع لون "له/عليه" العام في AGENTS؛ هنا المطابقة مع شاشة الموردين بالديسكتوب.
    return { text: "باقي له", tone: "red", amount };
  }
  if (amount < 0) {
    // منظور الرصيد: المورد مدين للمحل (الرصيد سالب) => "باقي عليه" ويظهر أخضر.
    // Desktop shows success/green for non-positive balance (SuppliersPage.tsx:610 else success).
    return { text: "باقي عليه", tone: "green", amount: Math.abs(amount) };
  }
  return { text: "مفيش رصيد", tone: "muted", amount: 0 };
}

/** Permission gate for supplier money. Server is the real enforcer. */
export function canSeeSupplierBalance(hasTabSuppliersAccount: boolean): boolean {
  return hasTabSuppliersAccount === true;
}

export function normalizeSupplierSearch(value: string, maxLength = 120): string {
  return toLatinDigits(value).trim().slice(0, maxLength);
}

export type SupplierCategory = "phones" | "accessories" | "parts";

export const SUPPLIER_CATEGORY_OPTIONS: ReadonlyArray<{ key: SupplierCategory; label: string }> = [
  { key: "phones", label: "هواتف" },
  { key: "accessories", label: "إكسسوارات" },
  { key: "parts", label: "قطع غيار" },
];

export function parseSupplierCategories(value: string | null | undefined): SupplierCategory[] {
  if (typeof value !== "string" || !value.trim()) return [];
  const allowed = new Set(SUPPLIER_CATEGORY_OPTIONS.map((o) => o.key));
  const out: SupplierCategory[] = [];
  for (const part of value.split(",")) {
    const key = part.trim() as SupplierCategory;
    if (allowed.has(key) && !out.includes(key)) out.push(key);
  }
  return out;
}

export function toggleSupplierCategory(
  selected: SupplierCategory[],
  key: SupplierCategory,
): SupplierCategory[] {
  return selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key];
}

export type SupplierFormValues = {
  name: string;
  phone: string;
  address: string;
  business: string;
  notes: string;
  categories: SupplierCategory[];
};

export type SupplierFormErrors = Partial<Record<keyof SupplierFormValues, string>>;

export function normalizeSupplierPhoneInput(value: string): string {
  return toLatinDigits(value).replace(/[^\d+]/g, "").slice(0, 40);
}

export function validateSupplierForm(values: SupplierFormValues): SupplierFormErrors {
  const errors: SupplierFormErrors = {};
  const name = values.name.trim();
  if (!name) errors.name = "اسم المورد مطلوب";
  else if (name.length > 160) errors.name = "اسم المورد أطول من 160 حرف";
  const phone = normalizeSupplierPhoneInput(values.phone).trim();
  if (phone.length > 40) errors.phone = "رقم التليفون أطول من 40 حرف";
  const address = values.address.trim();
  if (address.length > 300) errors.address = "العنوان أطول من 300 حرف";
  const business = values.business.trim();
  if (business.length > 120) errors.business = "النشاط أطول من 120 حرف";
  const notes = values.notes.trim();
  if (notes.length > 500) errors.notes = "الملاحظات أطول من 500 حرف";
  const allowed = new Set(SUPPLIER_CATEGORY_OPTIONS.map((o) => o.key));
  if (values.categories.some((c) => !allowed.has(c))) errors.categories = "تصنيف غير معروف";
  if (new Set(values.categories).size !== values.categories.length) errors.categories = "لا يمكن تكرار التصنيف";
  return errors;
}

export function buildSupplierCreateBody(values: SupplierFormValues): Record<string, unknown> {
  const name = values.name.trim();
  const phone = normalizeSupplierPhoneInput(values.phone).trim();
  const address = values.address.trim();
  const business = values.business.trim();
  const notes = values.notes.trim();
  const categories = values.categories.filter((c) => SUPPLIER_CATEGORY_OPTIONS.some((o) => o.key === c));
  return {
    name,
    ...(phone ? { phone } : {}),
    ...(address ? { address } : {}),
    ...(business ? { business } : {}),
    ...(notes ? { notes } : {}),
    ...(categories.length > 0 ? { categories } : {}),
  };
}

export function buildSupplierUpdateBody(
  values: SupplierFormValues,
  original: SupplierFormValues,
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  const name = values.name.trim();
  if (name !== original.name.trim()) body.name = name;

  const phone = normalizeSupplierPhoneInput(values.phone).trim();
  if (phone !== normalizeSupplierPhoneInput(original.phone).trim()) body.phone = phone;

  const address = values.address.trim();
  if (address !== original.address.trim()) body.address = address;

  const business = values.business.trim();
  if (business !== original.business.trim()) body.business = business;

  const notes = values.notes.trim();
  if (notes !== original.notes.trim()) body.notes = notes;

  const cats = values.categories.filter((c) => SUPPLIER_CATEGORY_OPTIONS.some((o) => o.key === c));
  const origCats = original.categories.filter((c) => SUPPLIER_CATEGORY_OPTIONS.some((o) => o.key === c));
  if (cats.join(",") !== origCats.join(",")) body.categories = cats;

  return body;
}

export function supplierFormValuesFromRow(row: SupplierListRow | null): SupplierFormValues {
  return {
    name: row?.name ?? "",
    phone: row?.phone ?? "",
    address: row?.address ?? "",
    business: row?.business ?? "",
    notes: row?.notes ?? "",
    categories: parseSupplierCategories(row?.categories),
  };
}


export type SupplierStatusAction = "activate" | "deactivate";

export function supplierIsActive(row: Pick<SupplierListRow, "is_active"> | null | undefined): boolean {
  if (!row) return false;
  return row.is_active === 1 || row.is_active === true;
}

export function supplierStatusAction(isActive: boolean): SupplierStatusAction {
  return isActive ? "deactivate" : "activate";
}

export function supplierStatusActionLabel(action: SupplierStatusAction): string {
  if (action === "activate") return "إعادة تفعيل المورد";
  return "تعطيل المورد";
}

export function supplierStatusActionTone(action: SupplierStatusAction): "destructive" | "secondary" {
  return action === "activate" ? "secondary" : "destructive";
}

export function buildSupplierStatusBody(isActive: boolean, reason: string): { is_active: boolean; reason?: string } {
  const r = reason.trim().slice(0, 300);
  if (r) return { is_active: isActive, reason: r };
  return { is_active: isActive };
}

export function supplierActiveChip(isActive: boolean): { label: string; tone: "available" | "canceled" } {
  return isActive ? { label: "نشط", tone: "available" } : { label: "غير نشط", tone: "canceled" };
}

export function canShowSupplierStatusAction(canManage: boolean): boolean {
  return canManage === true;
}

export function supplierDeactivationBalanceWarning(
  balance: number | null | undefined,
  showBalance: boolean,
): string | null {
  if (!showBalance) return null;
  const amount = typeof balance === "number" && Number.isFinite(balance) ? balance : 0;
  if (amount === 0) return null;
  const bal = supplierBalanceLabel(amount);
  return `عليه رصيد: ${bal.text} ${formatEGP(bal.amount)} — هيفضل مسجّل لكن المورد مش هيظهر في القائمة النشطة.`;
}

export function shouldShowLoadedSupplierOwedTotal(input: {
  search: string;
  status: "active" | "inactive" | "all";
  count: number;
  cap?: number;
}): boolean {
  if (input.search.trim()) return false;
  if (input.status !== "active") return false;
  const cap = typeof input.cap === "number" && Number.isFinite(input.cap) ? input.cap : 200;
  if (input.count >= cap) return false;
  return true;
}

export function isSupplierFormDirty(values: SupplierFormValues, original: SupplierFormValues): boolean {
  return JSON.stringify({
    name: values.name.trim(),
    phone: normalizeSupplierPhoneInput(values.phone).trim(),
    address: values.address.trim(),
    business: values.business.trim(),
    notes: values.notes.trim(),
    categories: values.categories,
  }) !== JSON.stringify({
    name: original.name.trim(),
    phone: normalizeSupplierPhoneInput(original.phone).trim(),
    address: original.address.trim(),
    business: original.business.trim(),
    notes: original.notes.trim(),
    categories: original.categories,
  });
}

export function hasSupplierFormErrors(errors: SupplierFormErrors): boolean {
  return Object.values(errors).some((v) => typeof v === "string" && v.length > 0);
}

export function filterSupplierOptions(
  options: SupplierOption[],
  query: string,
): SupplierOption[] {
  const q = normalizeSupplierSearch(query).toLowerCase();
  if (!q) return options;
  return options.filter((o) => {
    const name = toLatinDigits(o.name).toLowerCase();
    return name.includes(q);
  });
}

export type SupplierDetailTab = "invoices" | "products" | "statement" | "schedule";

export const SUPPLIER_DETAIL_TABS: ReadonlyArray<{ key: SupplierDetailTab; label: string; perms: string[] }> = [
  { key: "invoices", label: "فواتير الشراء", perms: ["tab.suppliers.purchases"] },
  { key: "products", label: "الأصناف", perms: ["tab.suppliers.products"] },
  { key: "statement", label: "الحساب", perms: ["tab.suppliers.account"] },
  { key: "schedule", label: "جدول السداد", perms: ["action.supplier.schedule.manage", "action.supplier.pay"] },
];

export function visibleSupplierDetailTabs(can: (p: string) => boolean): SupplierDetailTab[] {
  return SUPPLIER_DETAIL_TABS.filter((t) => t.perms.some((p) => can(p))).map((t) => t.key);
}

export function resolveSupplierDetailTab(requested: SupplierDetailTab, visible: SupplierDetailTab[]): SupplierDetailTab {
  if (visible.includes(requested)) return requested;
  return visible[0] ?? "invoices";
}

export function supplierScheduleStatusLabel(status: string): { label: string; tone: "scheduled" | "available" | "canceled" } {
  if (status === "paid") return { label: "مسدد", tone: "available" };
  if (status === "cancelled") return { label: "ملغي", tone: "canceled" };
  return { label: "مجدول", tone: "scheduled" };
}

export function supplierStatementTypeLabel(type: string): string {
  if (type === "purchase") return "فاتورة شراء";
  if (type === "payment") return "دفعة";
  if (type === "return") return "مرتجع";
  if (type === "schedule") return "دفعة مجدولة";
  return type;
}

export function supplierStatementStatusLabel(status: string): { label: string; tone: "available" | "due" | "scheduled" } {
  if (status === "paid") return { label: "مسددة", tone: "available" };
  if (status === "scheduled") return { label: "مجدول", tone: "scheduled" };
  return { label: "غير مسددة", tone: "due" };
}

export function canShowSupplierPayAction(canPay: boolean, rowStatus: string, supplierActive: boolean): boolean {
  return canPay && rowStatus === "scheduled" && supplierActive;
}

export function canShowSupplierScheduleManageAction(canManage: boolean, rowStatus: string): boolean {
  return canManage && rowStatus === "scheduled";
}

export function supplierPayDisabledReason(supplierActive: boolean): string | null {
  if (!supplierActive) return "فعّل المورد أولًا";
  return null;
}

export function buildSupplierPaymentBody(input: {
  amount: number;
  methodCode: string;
  note?: string;
  dryRun?: boolean;
  scheduleId?: number | null;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    amount: input.amount,
    payments: [{ account: input.methodCode, amount: input.amount }],
  };
  const note = input.note?.trim();
  if (note) body.note = note;
  if (input.dryRun) body.dry_run = true;
  if (typeof input.scheduleId === "number" && input.scheduleId > 0) body.schedule_id = input.scheduleId;
  return body;
}

export function buildSupplierScheduleCreateBody(input: { due_date: string; amount: number; note?: string }): Record<string, unknown> {
  const body: Record<string, unknown> = { due_date: input.due_date, amount: input.amount };
  const note = input.note?.trim();
  if (note) body.note = note;
  return body;
}

export function buildSupplierScheduleUpdateBody(input: { due_date: string; amount: number; note?: string }): Record<string, unknown> {
  const body: Record<string, unknown> = { due_date: input.due_date, amount: input.amount };
  const note = input.note?.trim();
  if (note) body.note = note;
  return body;
}

export function buildSupplierSchedulePostponeBody(input: { due_date: string; reason?: string }): Record<string, unknown> {
  const body: Record<string, unknown> = { due_date: input.due_date };
  const reason = input.reason?.trim();
  if (reason) body.reason = reason;
  return body;
}

export function buildSupplierScheduleCancelBody(input: { reason?: string }): Record<string, unknown> {
  const reason = input.reason?.trim();
  if (reason) return { reason };
  return {};
}

export function isSupplierPaymentPlanMismatch(error: unknown): boolean {
  const e = error as { code?: string } | null;
  return e?.code === "SUPPLIER_PAYMENT_PLAN_MISMATCH";
}

export function supplierPaymentErrorMessage(error: unknown): string {
  const e = error as { code?: string; messageAr?: string; message?: string } | null;
  if (e?.code === "FORBIDDEN") return "ليس لديك صلاحية هذه العملية";
  if (e?.code === "SUPPLIER_INACTIVE") return "لا يمكن تسجيل دفعة لمورد غير نشط. فعّل المورد أولًا.";
  return e?.messageAr ?? e?.message ?? "تعذّر تنفيذ العملية.";
}

export function visibleStatementLines<T>(lines: T[], shown: number): T[] {
  return lines.slice(0, Math.max(0, shown));
}

export type SupplierPaymentKeys = { previewKey: string; commitKey: string };

export function makeLocalIdempotencyKey(): string {
  const c = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (c?.randomUUID) return c.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = Math.floor(Math.random() * 16);
    const v = ch === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function createSupplierPaymentKeys(makeKey: () => string = makeLocalIdempotencyKey): SupplierPaymentKeys {
  let previewKey = `preview-${makeKey()}`;
  let commitKey = `commit-${makeKey()}`;
  if (previewKey === commitKey) commitKey = `commit-${makeKey()}-2`;
  return { previewKey, commitKey };
}

export function rotateSupplierPaymentKeysAfterMismatch(
  makeKey: () => string = makeLocalIdempotencyKey,
): SupplierPaymentKeys {
  // New preview+commit after mismatch: old preview/commit must never be reused.
  return createSupplierPaymentKeys(makeKey);
}

export function rotateSupplierPaymentKeysAfterSuccess(
  makeKey: () => string = makeLocalIdempotencyKey,
): SupplierPaymentKeys {
  return createSupplierPaymentKeys(makeKey);
}

export function isCommittedSupplierPaymentResponse(raw: unknown): boolean {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!r) return false;
  if (r.dry_run !== false) return false;
  return typeof r.transaction_id === "number" && Number.isFinite(r.transaction_id);
}

export type SupplierStatementDatePreset = "all" | "today" | "last7" | "month";

export function cairoIsoDate(now: Date = new Date()): string {
  // en-CA yields YYYY-MM-DD
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function shiftIsoDate(iso: string, days: number): string {
  const [ys, ms, ds] = iso.split("-");
  const y = Number(ys);
  const m = Number(ms);
  const d = Number(ds);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function resolveSupplierStatementDateRange(
  preset: SupplierStatementDatePreset,
  now: Date = new Date(),
): { date_from?: string; date_to?: string } {
  if (preset === "all") return {};
  const today = cairoIsoDate(now);
  if (preset === "today") return { date_from: today, date_to: today };
  if (preset === "last7") return { date_from: shiftIsoDate(today, -6), date_to: today };
  // month
  return { date_from: `${today.slice(0, 7)}-01`, date_to: today };
}

export function normalizeDateInput(value: string): string {
  return value
    .trim()
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[^\d-]/g, "")
    .slice(0, 10);
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [ys, ms, ds] = value.split("-");
  const y = Number(ys);
  const m = Number(ms);
  const d = Number(ds);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function validateSupplierStatementDateRange(input: { date_from: string; date_to: string }): string | null {
  const from = input.date_from.trim();
  const to = input.date_to.trim();
  if (from && !isValidIsoDate(from)) return "تاريخ البداية غير صحيح";
  if (to && !isValidIsoDate(to)) return "تاريخ النهاية غير صحيح";
  if (from && to && from > to) return "تاريخ البداية بعد تاريخ النهاية";
  return null;
}
