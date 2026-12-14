import { egpToPiasters, formatEGP } from "@cashier/shared";
import { balanceNote, creditLimitNote } from "../sales/customerInfo";
import { toLatinDigits } from "../repairs/logic";
import type { CustomerListItem, CustomerStatement, CustomerStatementLine } from "../lib/api";

export type CustomerListRow = {
  id: number;
  name: string;
  phone: string | null;
  notes: string | null;
  is_active: number | boolean;
  credit_limit: number | null;
  created_at: string | null;
  remaining: number;
  oldest_doc_date: string | null;
  document_count: number;
};

export type CustomerFilter = "active" | "due" | "inactive";

export const CUSTOMER_FILTER_OPTIONS: ReadonlyArray<{ key: CustomerFilter; label: string }> = [
  { key: "active", label: "النشطين" },
  { key: "due", label: "عليهم باقي" },
  { key: "inactive", label: "غير النشطين" },
];

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
function readString(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}
function readNumber(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function normalizeOne(raw: unknown): CustomerListRow | null {
  const r = asRecord(raw);
  if (!r) return null;
  const id = readNumber(r.id);
  const name = readString(r.name)?.trim();
  if (typeof id !== "number" || !Number.isInteger(id) || id <= 0 || !name) return null;
  const remaining = readNumber(r.remaining) ?? 0;
  const creditLimitRaw = r.credit_limit;
  const credit_limit =
    creditLimitRaw === null ? null : typeof creditLimitRaw === "number" && Number.isFinite(creditLimitRaw) ? Math.round(creditLimitRaw) : null;
  const isActive = r.is_active;
  return {
    id,
    name,
    phone: readString(r.phone),
    notes: readString(r.notes),
    is_active: isActive === false || isActive === 0 ? 0 : 1,
    credit_limit,
    created_at: readString(r.created_at),
    remaining: Math.round(remaining),
    oldest_doc_date: readString(r.oldest_doc_date),
    document_count: readNumber(r.document_count) ?? 0,
  };
}

/** Server returns {items,page,page_size,total}; tolerate a plain array too. Bad rows are dropped. */
export function normalizeCustomerListResponse(raw: unknown): { items: CustomerListRow[]; total: number } {
  const root = asRecord(raw);
  const arr = Array.isArray(raw)
    ? raw
    : Array.isArray(root?.items)
      ? (root.items as unknown[])
      : [];
  const items: CustomerListRow[] = [];
  for (const item of arr) {
    const row = normalizeOne(item);
    if (row) items.push(row);
  }
  const totalRaw = readNumber(root?.total);
  const total = typeof totalRaw === "number" && totalRaw >= 0 ? Math.round(totalRaw) : items.length;
  return { items, total };
}

export function normalizeCustomerSearch(value: string, maxLength = 120): string {
  return toLatinDigits(value).trim().slice(0, maxLength);
}

export function buildCustomerListQuery(params: {
  search: string;
  filter: CustomerFilter;
  page: number;
  pageSize?: number;
}): { search?: string; status: "active" | "inactive" | "all"; due_only?: boolean; page: number; page_size: number } {
  const search = normalizeCustomerSearch(params.search, 120);
  const pageSize = params.pageSize ?? 20;
  if (params.filter === "inactive") {
    return { ...(search ? { search } : {}), status: "inactive", page: params.page, page_size: pageSize };
  }
  if (params.filter === "due") {
    return { ...(search ? { search } : {}), status: "active", due_only: true, page: params.page, page_size: pageSize };
  }
  return { ...(search ? { search } : {}), status: "active", page: params.page, page_size: pageSize };
}

export type BalanceChip = { label: string; tone: "debt" | "credit" | "muted"; amount: number };

/**
 * Balance label/tone for customer rows.
 * Desktop evidence (amount tone): apps/desktop/src/renderer/src/pages/CustomersPage.tsx:479 header "باقي عليه",
 * :527 money tone `remaining > 0 ? "payable" : "success"`. Detail stat label: CustomerDetails.tsx:313 "باقي عليه"
 * tone payable when remaining>0 (:314-315). Meaning reuses sales/customerInfo.balanceNote (عليه/له/لا يوجد رصيد).
 * Task requires chip labels: "باقي عليه" / "مفيش رصيد" / "له" (negative).
 */
export function customerBalanceChip(remainingPiasters: unknown): BalanceChip {
  const amount = typeof remainingPiasters === "number" && Number.isFinite(remainingPiasters) ? Math.round(remainingPiasters) : 0;
  // Reuse balanceNote for the threshold/meaning (no duplicated business rule).
  const note = balanceNote(amount);
  if (note?.tone === "debt") return { label: "باقي عليه", tone: "debt", amount };
  if (note?.tone === "credit") return { label: "له", tone: "credit", amount: Math.abs(amount) };
  return { label: "مفيش رصيد", tone: "muted", amount: 0 };
}

export function customerStatusChip(isActive: unknown): { label: string; tone: "active" | "inactive" } {
  const active = isActive === 1 || isActive === true;
  // Desktop evidence: CustomersPage.tsx:509 shows "معطل" / "نشط".
  return active ? { label: "نشط", tone: "active" } : { label: "معطل", tone: "inactive" };
}

export function formatCustomerSecondary(row: Pick<CustomerListRow, "phone" | "credit_limit">): string {
  const parts: string[] = [];
  const phone = row.phone?.trim();
  // LRM keeps phone digits readable in an RTL line.
  if (phone) parts.push(`\u200E${phone}\u200E`);
  parts.push(creditLimitNote(row.credit_limit).text);
  return parts.join(" · ");
}

export function customerLineLabel(type: string): string {
  // Desktop evidence: apps/desktop/src/renderer/src/lib/customers.ts:33-39
  if (type === "sale") return "فاتورة بيع";
  if (type === "opening") return "رصيد افتتاحي";
  if (type === "payment") return "دفعة استُلمت";
  if (type === "return") return "مرتجع";
  return type || "حركة";
}

export function customerDocumentLabel(docType: string): string {
  // Desktop evidence: apps/desktop/src/renderer/src/lib/customers.ts:29-31
  return docType === "customer_opening" ? "رصيد افتتاحي" : "فاتورة بيع";
}

export function lineMethod(line: Pick<CustomerStatementLine, "type" | "method" | "refund_amount" | "debt_reduction">): string {
  // Desktop evidence: apps/desktop/src/renderer/src/pages/CustomerDetails.tsx:96-104
  if (line.type === "payment") return line.method?.trim() || "—";
  if (line.type === "return") {
    if ((line.refund_amount ?? 0) > 0) return "استرداد نقدي";
    if ((line.debt_reduction ?? 0) > 0) return "خصم من الباقي";
    return "—";
  }
  return line.method?.trim() || "آجل";
}

export function lineTitle(line: Pick<CustomerStatementLine, "type" | "number">): string {
  const base = customerLineLabel(line.type);
  return line.number == null ? base : `${base} #${line.number}`;
}

export type StatementStatusFilter = "all" | "paid" | "unpaid";

export function filterStatementLines(
  lines: CustomerStatementLine[],
  status: StatementStatusFilter,
): CustomerStatementLine[] {
  if (status === "all") return lines;
  return lines.filter((l) => l.status === status);
}

export function isIsoDateText(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
}

export function buildStatementQuery(params: {
  status: StatementStatusFilter;
  dateFrom: string;
  dateTo: string;
}): { status: StatementStatusFilter; date_from?: string; date_to?: string } | { error: string } {
  const from = params.dateFrom.trim();
  const to = params.dateTo.trim();
  if (from && !isIsoDateText(from)) return { error: "تاريخ (من) لازم يكون بصيغة YYYY-MM-DD" };
  if (to && !isIsoDateText(to)) return { error: "تاريخ (إلى) لازم يكون بصيغة YYYY-MM-DD" };
  if (from && to && from > to) return { error: "تاريخ (من) لازم يكون قبل أو يساوي تاريخ (إلى)" };
  return {
    status: params.status,
    ...(from ? { date_from: from } : {}),
    ...(to ? { date_to: to } : {}),
  };
}

export function canShowStatement(canCollect: boolean): boolean {
  return canCollect === true;
}

export function canManageCustomer(canManage: boolean): boolean {
  return canManage === true;
}

export function countLabel(n: number): string {
  if (n === 0) return "لا يوجد عملاء";
  if (n === 1) return "عميل واحد";
  if (n === 2) return "عميلين";
  if (n >= 3 && n <= 10) return `${n} عملاء`;
  return `${n} عميل`;
}

export function formatMoney(value: number): string {
  return formatEGP(value);
}

/* ── Phase 2: form / status ─────────────────────────────────────────────── */

export type CreditLimitMode = "unlimited" | "blocked" | "limit";

export type CustomerFormValues = {
  name: string;
  phone: string;
  notes: string;
  creditMode: CreditLimitMode;
  creditLimitEgp: string;
};

export type CustomerFormErrors = Partial<Record<keyof CustomerFormValues | "form", string>>;

export function normalizeCustomerPhoneInput(value: string): string {
  return toLatinDigits(value).replace(/[^\d+]/g, "").slice(0, 40);
}

export function creditLimitModeFromValue(limit: number | null | undefined): CreditLimitMode {
  if (limit === null || limit === undefined) return "unlimited";
  if (limit === 0) return "blocked";
  return "limit";
}

export function customerFormValuesFromRow(row: CustomerListRow | null): CustomerFormValues {
  return {
    name: row?.name ?? "",
    phone: row?.phone ?? "",
    notes: row?.notes ?? "",
    creditMode: creditLimitModeFromValue(row?.credit_limit),
    creditLimitEgp:
      row?.credit_limit != null && row.credit_limit > 0 ? String(row.credit_limit / 100) : "",
  };
}

function parseCreditLimitPiasters(values: Pick<CustomerFormValues, "creditMode" | "creditLimitEgp">): { value: number | null } | { error: string } {
  if (values.creditMode === "unlimited") return { value: null };
  if (values.creditMode === "blocked") return { value: 0 };
  // limit mode: amount is in EGP; convert to piasters (integer). Empty is missing, 0/negative invalid.
  const raw = toLatinDigits(values.creditLimitEgp).trim();
  if (!raw) return { error: "أقصى باقي مسموح مطلوب" };
  const piasters = egpToPiasters(raw);
  if (piasters == null || piasters <= 0) return { error: "أقصى باقي مسموح لازم يكون أكبر من صفر" };
  return { value: piasters };
}

export function validateCustomerForm(values: CustomerFormValues): CustomerFormErrors {
  const errors: CustomerFormErrors = {};
  const name = values.name.trim();
  if (!name) errors.name = "اسم العميل مطلوب";
  else if (name.length > 160) errors.name = "اسم العميل أطول من 160 حرف";
  const phone = normalizeCustomerPhoneInput(values.phone).trim();
  if (phone.length > 40) errors.phone = "رقم التليفون أطول من 40 حرف";
  const notes = values.notes.trim();
  if (notes.length > 500) errors.notes = "الملاحظات أطول من 500 حرف";
  const limit = parseCreditLimitPiasters(values);
  if ("error" in limit) errors.creditLimitEgp = limit.error;
  return errors;
}

export function hasCustomerFormErrors(errors: CustomerFormErrors): boolean {
  return Object.values(errors).some(Boolean);
}

export function buildCustomerCreateBody(values: CustomerFormValues): Record<string, unknown> | { error: CustomerFormErrors } {
  const errors = validateCustomerForm(values);
  if (hasCustomerFormErrors(errors)) return { error: errors };
  const limit = parseCreditLimitPiasters(values);
  if ("error" in limit) return { error: { creditLimitEgp: limit.error } };
  const name = values.name.trim();
  const phone = normalizeCustomerPhoneInput(values.phone).trim();
  const notes = values.notes.trim();
  return {
    name,
    ...(phone ? { phone } : {}),
    ...(notes ? { notes } : {}),
    credit_limit: limit.value,
  };
}

export function buildCustomerUpdateBody(
  values: CustomerFormValues,
  original: CustomerFormValues,
): Record<string, unknown> | { error: CustomerFormErrors } | { noChange: true } {
  const errors = validateCustomerForm(values);
  if (hasCustomerFormErrors(errors)) return { error: errors };
  const body: Record<string, unknown> = {};

  const name = values.name.trim();
  if (name !== original.name.trim()) body.name = name;

  const phone = normalizeCustomerPhoneInput(values.phone).trim();
  const origPhone = normalizeCustomerPhoneInput(original.phone).trim();
  // update schema allows clearing (clearableText, schemas.ts:523) so send "" when cleared.
  if (phone !== origPhone) body.phone = phone;

  const notes = values.notes.trim();
  const origNotes = original.notes.trim();
  // update schema allows clearing (clearableText, schemas.ts:524) so send "" when cleared.
  if (notes !== origNotes) body.notes = notes;

  const limit = parseCreditLimitPiasters(values);
  if ("error" in limit) return { error: { creditLimitEgp: limit.error } };
  const origLimit = parseCreditLimitPiasters(original);
  const origValue = "value" in origLimit ? origLimit.value : null;
  if (limit.value !== origValue) body.credit_limit = limit.value;

  if (Object.keys(body).length === 0) return { noChange: true };
  return body;
}

export function isCustomerFormDirty(values: CustomerFormValues, original: CustomerFormValues): boolean {
  if (values.name !== original.name) return true;
  if (normalizeCustomerPhoneInput(values.phone) !== normalizeCustomerPhoneInput(original.phone)) return true;
  if (values.notes !== original.notes) return true;
  if (values.creditMode !== original.creditMode) return true;
  if (toLatinDigits(values.creditLimitEgp).trim() !== toLatinDigits(original.creditLimitEgp).trim()) return true;
  return false;
}

export function buildCustomerStatusBody(isActive: boolean, reason?: string): { is_active: boolean; reason?: string } {
  const r = reason?.trim();
  return r ? { is_active: isActive, reason: r } : { is_active: isActive };
}

export function canShowCustomerManageActions(canManage: boolean): boolean {
  return canManage === true;
}

export function customerStatusActionLabel(isActive: boolean): string {
  return isActive ? "تعطيل العميل" : "تفعيل العميل";
}

/* ── Phase 2.5: details presentation (pure) ─────────────────────────────── */

export function displayPhone(value: string | null | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  // Normalize Arabic-Indic digits so the same number never shows in mixed scripts.
  const normalized = toLatinDigits(raw).trim();
  return normalized || null;
}

export type HeroBalance = {
  amountLabel: string;
  caption: string;
  tone: "debt" | "credit" | "muted";
};

export function customerHeroBalance(remainingPiasters: unknown): HeroBalance {
  const amount = typeof remainingPiasters === "number" && Number.isFinite(remainingPiasters) ? Math.round(remainingPiasters) : 0;
  if (amount > 0) {
    return { amountLabel: formatEGP(amount), caption: "باقي عليه", tone: "debt" };
  }
  if (amount < 0) {
    return { amountLabel: formatEGP(Math.abs(amount)), caption: "له رصيد", tone: "credit" };
  }
  return { amountLabel: "مفيش باقي", caption: "", tone: "muted" };
}

export type CustomerInfoRow = { key: string; label: string; value: string; ltr?: boolean };

export function buildCustomerInfoRows(row: {
  phone: string | null | undefined;
  credit_limit: number | null | undefined;
  notes: string | null | undefined;
}): CustomerInfoRow[] {
  const out: CustomerInfoRow[] = [];
  const phone = displayPhone(row.phone);
  if (phone) out.push({ key: "phone", label: "الهاتف", value: phone, ltr: true });
  out.push({ key: "credit_limit", label: "حد الآجل", value: creditLimitNote(row.credit_limit).text });
  const notes = row.notes?.trim();
  if (notes) out.push({ key: "notes", label: "ملاحظات", value: notes });
  return out;
}

export type StatementRowTone = "debt" | "credit" | "muted";

export type StatementRowView = {
  key: string;
  title: string;
  meta: string;
  amountText: string;
  amountTone: StatementRowTone;
  balanceAfterText: string;
};

export function statementRowView(line: CustomerStatementLine): StatementRowView {
  const title = lineTitle({ type: line.type, number: line.number });
  const method = lineMethod({ type: line.type, method: line.method, refund_amount: line.refund_amount, debt_reduction: line.debt_reduction });
  const meta = `${line.date} · ${method}`;

  const amount = typeof line.amount === "number" && Number.isFinite(line.amount) ? Math.round(line.amount) : 0;
  const abs = Math.abs(amount);

  let amountText: string;
  let amountTone: StatementRowTone;
  switch (line.type) {
    case "payment":
      amountText = `استلمنا ${formatEGP(abs)}`;
      amountTone = "credit";
      break;
    case "return":
      amountText = `مرتجع ${formatEGP(abs)}`;
      amountTone = "credit";
      break;
    case "sale":
      amountText = `على العميل ${formatEGP(abs)}`;
      amountTone = "debt";
      break;
    case "opening":
      amountText = `على العميل ${formatEGP(abs)}`;
      amountTone = "debt";
      break;
    default:
      // Unknown type: safe fallback, no negative sign.
      amountText = formatEGP(abs);
      amountTone = "muted";
      break;
  }

  const balanceAfter = typeof line.balance_after === "number" && Number.isFinite(line.balance_after) ? Math.round(line.balance_after) : 0;
  return {
    key: String(line.key),
    title,
    meta,
    amountText,
    amountTone,
    balanceAfterText: `الباقي بعد ${formatEGP(balanceAfter)}`,
  };
}

export function visibleStatementRows(lines: CustomerStatementLine[], expanded: boolean, limit = 20): { rows: StatementRowView[]; hasMore: boolean; remaining: number } {
  const total = lines.length;
  if (expanded || total <= limit) {
    return { rows: lines.map(statementRowView), hasMore: false, remaining: 0 };
  }
  const tail = lines.slice(Math.max(0, total - limit));
  return { rows: tail.map(statementRowView), hasMore: true, remaining: total - tail.length };
}

export function canShowEditAction(canManage: boolean): boolean {
  return canManage === true;
}

export function canShowStatusAction(canManage: boolean): boolean {
  return canManage === true;
}

/* ── Phase 3: collection + opening balance (pure) ─────────────────────── */

// Server reads this exact header (apps/server/src/routes/idempotentWrite.ts:10).
export const IDEMPOTENCY_HEADER = "x-idempotency-key";

// Same unit as mobile sales checkout (SaleCheckout.tsx uses listPaymentMethods("shop")).
export const CUSTOMER_COLLECTION_UNIT = "shop" as const;

/**
 * Defensive client-side mirror of server getPaymentMethods/postCash for customer collections:
 * allowed = own activity drawer OR non-cash non-service channel (wallet/instapay).
 * Main safe and service box (cash) must never be offered for customer money (AGENTS 4b).
 */
export function allowedCollectionPaymentMethods<T extends { code: string; type: string }>(
  methods: T[],
  unit: "shop" | "repair" = CUSTOMER_COLLECTION_UNIT,
): T[] {
  return methods.filter((m) => m.code === unit || m.type !== "cash");
}

export type CollectionAllocation = { doc_id: number; doc_type: "sales_invoice" | "customer_opening"; amount: number };
export type CollectionPayment = { account: string; amount: number };

export type CollectionFormState = {
  amountPiasters: number | null;
  note: string;
  payments: CollectionPayment[]; // empty => cash drawer default
};

export function normalizeCollectionPayments(
  rows: Array<{ account: string; amount: number | null | undefined }>,
): CollectionPayment[] {
  return rows
    .filter((r) => r.account && typeof r.amount === "number" && Number.isFinite(r.amount) && r.amount > 0)
    .map((r) => ({ account: r.account, amount: Math.round(r.amount as number) }));
}

export function collectionPaymentsTotal(payments: CollectionPayment[]): number {
  return payments.reduce((s, p) => s + p.amount, 0);
}

export function validateCollectionAmount(amountPiasters: number | null, remainingPiasters: number): string | null {
  if (amountPiasters == null || !Number.isInteger(amountPiasters) || amountPiasters <= 0) {
    return "أدخل مبلغًا صحيحًا أكبر من صفر";
  }
  if (amountPiasters > remainingPiasters) {
    return "المبلغ أكبر من الباقي على العميل";
  }
  return null;
}

export function validateCollectionPayments(params: {
  amountPiasters: number;
  payments: CollectionPayment[];
  useManualPayments: boolean;
}): string | null {
  if (!params.useManualPayments) return null; // drawer default
  if (params.payments.length === 0) return "اختر طريقة دفع وأدخل مبلغًا";
  const seen = new Set<string>();
  for (const p of params.payments) {
    if (!p.account) return "اختر طريقة الدفع";
    if (seen.has(p.account)) return "طريقة الدفع مكررة";
    seen.add(p.account);
    if (!Number.isInteger(p.amount) || p.amount <= 0) return "مبلغ طريقة الدفع غير صحيح";
  }
  const sum = collectionPaymentsTotal(params.payments);
  if (sum !== params.amountPiasters) return "مجموع طرق الدفع لازم يساوي مبلغ التحصيل";
  return null;
}

export function buildCollectionDryRunBody(params: {
  amountPiasters: number;
  payments: CollectionPayment[];
  useManualPayments: boolean;
  note: string;
}): Record<string, unknown> {
  const note = params.note.trim();
  return {
    amount: params.amountPiasters,
    dry_run: true,
    ...(note ? { note } : {}),
    ...(params.useManualPayments ? { payments: params.payments } : {}),
  };
}

export function allocationsToExpected(
  allocations: Array<{ doc_id: number; doc_type?: string; amount: number }>,
): CollectionAllocation[] {
  return allocations.map((a) => ({
    doc_type: a.doc_type === "customer_opening" ? "customer_opening" : "sales_invoice",
    doc_id: a.doc_id,
    amount: a.amount,
  }));
}

export function buildCollectionCommitBody(params: {
  amountPiasters: number;
  payments: CollectionPayment[];
  useManualPayments: boolean;
  note: string;
  expectedAllocations: CollectionAllocation[];
}): Record<string, unknown> {
  const note = params.note.trim();
  return {
    amount: params.amountPiasters,
    ...(note ? { note } : {}),
    ...(params.useManualPayments ? { payments: params.payments } : {}),
    expected_allocations: params.expectedAllocations,
  };
}

export function collectionPreviewKey(params: {
  amountPiasters: number | null;
  note: string;
  useManualPayments: boolean;
  payments: CollectionPayment[];
}): string {
  return JSON.stringify({
    amount: params.amountPiasters,
    note: params.note.trim(),
    useManualPayments: params.useManualPayments,
    payments: params.payments,
  });
}

export function isCollectionPreviewStale(params: {
  previewKey: string | null;
  current: { amountPiasters: number | null; note: string; useManualPayments: boolean; payments: CollectionPayment[] };
}): boolean {
  if (!params.previewKey) return true;
  return params.previewKey !== collectionPreviewKey(params.current);
}

/**
 * Idempotency key lifecycle (evidence: apps/server/src/routes/idempotentWrite.ts).
 * - server stores key+response ONLY after run() succeeds (insert after run, same tx) (:64-74).
 * - failed 4xx => run() threw before insert => NOT stored; same key may be reused for same-body retry.
 * - same key with different request hash/body => 409 IDEMPOTENCY_CONFLICT (:57-63).
 * - dry_run is never stored (:30).
 * Rule:
 * - new screen/open => new key.
 * - success => new key (next collection is a new operation).
 * - plan mismatch (CUSTOMER_PAYMENT_PLAN_MISMATCH) or any rejection that requires changing body => new key.
 * - network/timeout retry with IDENTICAL body => keep same key.
 */
export type IdempotencyFailureAction = "keep_same_key" | "new_key";

export function nextCollectionIdempotencyKey(
  currentKey: string,
  reason:
    | "new_screen"
    | "success"
    | "plan_mismatch"
    | "body_changed"
    | "network_retry_same_body",
  makeKey: () => string = () => `${Date.now()}-${Math.random()}`,
): string {
  if (reason === "network_retry_same_body") return currentKey;
  return makeKey();
}

export function idempotencyFailureAction(
  reason: "plan_mismatch" | "body_changed" | "network_retry_same_body" | "success",
): IdempotencyFailureAction {
  return reason === "network_retry_same_body" ? "keep_same_key" : "new_key";
}

export function canShowCollectAction(canCollect: boolean, remainingPiasters: number): boolean {
  return canCollect === true && remainingPiasters > 0;
}

export function canShowOpeningAction(params: {
  canManage: boolean;
  isActive: boolean;
  openingsTotal: number | null | undefined;
}): boolean {
  if (!params.canManage) return false;
  if (!params.isActive) return false;
  // If we know there is already an opening (>0), hide. If unknown (null/undefined), show and rely on server.
  if (typeof params.openingsTotal === "number" && params.openingsTotal > 0) return false;
  return true;
}

export function buildOpeningBalanceBody(params: {
  openingDate: string;
  amountPiasters: number | null;
  note: string;
}): Record<string, unknown> | { error: string } {
  const date = params.openingDate.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "التاريخ لازم يكون بصيغة YYYY-MM-DD" };
  const amount = params.amountPiasters;
  if (amount == null || !Number.isInteger(amount) || amount <= 0) return { error: "أدخل مبلغًا صحيحًا أكبر من صفر" };
  const note = params.note.trim();
  return { opening_date: date, total: amount, ...(note ? { notes: note } : {}) };
}
