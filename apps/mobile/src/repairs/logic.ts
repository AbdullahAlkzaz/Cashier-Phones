/** Pure repair helpers and payload types. Mirrors desktop pages/repairs/shared.ts. */
import {
  egpToPiasters,
  isValidLockPattern,
  lockPatternError,
  lockPatternPoints,
  type LockType,
} from "@cashier/shared";

export type RepairStatus = "received" | "in_progress" | "ready" | "delivered" | "cancelled";

export type RepairActions = {
  start: boolean;
  finish: boolean;
  add_part: boolean;
  edit: boolean;
  price_change: boolean;
  deliver: boolean;
  deposit: boolean;
  reassign: boolean;
};

export interface RepairRow {
  id: number;
  number: number;
  customer_name: string;
  customer_phone: string;
  device_model: string;
  fault: string;
  status: RepairStatus;
  estimated_price: number | null;
  final_price: number | null;
  received_at: string;
  deposits_paid: number;
  paid_net?: number;
  technician_id?: number | null;
  technician_name?: string | null;
  /** Server-computed permissions for this ticket and current viewer. */
  actions?: Partial<RepairActions>;
}

export interface RepairPage {
  items: RepairRow[];
  page: number;
  page_size: number;
  total: number;
}

export interface RepairStats {
  count: number;
  due: number;
  held: number;
}

export interface RepairPart {
  id: number;
  source: "stock" | "customer" | "external";
  product_id: number | null;
  product_name: string | null;
  description: string | null;
  qty: number;
  unit_price: number;
  /** Owner only. */
  cost_total?: number;
  non_returnable: number;
  voided_at: string | null;
}

export interface RepairPayment {
  id: number;
  type: "deposit" | "final" | "refund";
  amount: number;
  paid_at: string;
}

export interface RepairPriceRequest {
  id: number;
  old_price: number | null;
  new_price: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  requested_at: string;
}

export interface RepairDetail extends RepairRow {
  accessories: string | null;
  lock_code: string | null;
  lock_type?: LockType | null;
  notes: string | null;
  ready_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  refunded: number;
  final_paid: number;
  parts_price: number;
  /** Owner only: the server removes them for staff. */
  parts_cost?: number;
  profit?: number | null;
  parts: RepairPart[];
  payments: RepairPayment[];
  price_requests: RepairPriceRequest[];
}

export const STATUS_LABEL: Record<RepairStatus, string> = {
  received: "مستلم",
  in_progress: "تحت الصيانة",
  ready: "جاهز للتسليم",
  delivered: "مسلّم",
  cancelled: "ملغاة",
};

// Each status has its own color: received=sky, in_progress=orange, ready=green,
// delivered=deep green, cancelled=red.
export type RepairTone = "received" | "working" | "available" | "delivered" | "cancelled";
export const STATUS_TONE: Record<RepairStatus, RepairTone> = {
  received: "received",
  in_progress: "working",
  ready: "available",
  delivered: "delivered",
  cancelled: "cancelled",
};

export const PAYMENT_LABEL: Record<RepairPayment["type"], string> = {
  deposit: "عربون",
  final: "سداد نهائي",
  refund: "إرجاع",
};

export const PRICE_REQUEST_LABEL: Record<RepairPriceRequest["status"], string> = {
  pending: "بانتظار رد العميل",
  approved: "وافق العميل",
  rejected: "رفض العميل",
};

export const PROGRESS_STEPS = [
  { key: "received", label: "مستلم" },
  { key: "in_progress", label: "تحت الصيانة" },
  { key: "ready", label: "جاهز" },
  { key: "delivered", label: "مسلّم" },
];

const TABS = [
  { key: "open", label: "المفتوحة" },
  { key: "work", label: "مستلمة + قيد الصيانة" },
  { key: "received", label: "مستلمة" },
  { key: "in_progress", label: "قيد الصيانة" },
  { key: "ready", label: "جاهزة" },
  { key: "delivered", label: "مسلّمة" },
  { key: "cancelled", label: "ملغاة" },
  { key: "all", label: "الكل" },
];

type Can = (permission: string) => boolean;

export function repairTabs(can: Can): Array<{ key: string; label: string }> {
  return TABS.filter((tab) => tab.key !== "work" || can("action.repair.work"));
}

export function defaultRepairTab(can: Can): string {
  return !can("action.repair.deliver") && can("action.repair.work") ? "work" : "ready";
}

export const WORKSHOP_SECTIONS = [
  { key: "received", label: "ينتظر البدء", icon: "clock" },
  { key: "in_progress", label: "تحت الصيانة", icon: "wrench" },
  { key: "ready", label: "جاهز للتسليم", icon: "package-check" },
] as const;

export type WorkshopStatus = (typeof WORKSHOP_SECTIONS)[number]["key"];

export type RepairActionKey = keyof RepairActions;

/** UI shows an action only when the server explicitly returned true for it. */
export function repairActionAllowed(
  row: { actions?: Partial<RepairActions> | null },
  action: RepairActionKey,
): boolean {
  return row.actions?.[action] === true;
}

export function technicianDisplayName(row: { technician_name?: string | null }): string | null {
  const name = typeof row.technician_name === "string" ? row.technician_name.trim() : "";
  return name || null;
}

export function canSeeRepairMoney(isOwner: boolean, can: Can): boolean {
  return (
    isOwner ||
    can("action.repair.collectPayment") ||
    can("action.repair.deliver") ||
    can("action.repair.decidePrice") ||
    can("action.repair.cancel")
  );
}

export const TAB_ICON: Record<string, string> = {
  open: "inbox",
  work: "wrench",
  received: "smartphone",
  in_progress: "wrench",
  ready: "circle-check",
  delivered: "package-check",
  cancelled: "ban",
  all: "list",
};

export const REPAIR_PAGE_SIZE = 20;
const SEARCH_MAX = 40;

export function repairQuery(params: { status: string; search: string; page?: number }): string {
  const parts = [`status=${encodeURIComponent(params.status)}`];
  const search = params.search.trim().slice(0, SEARCH_MAX);
  if (search) parts.push(`search=${encodeURIComponent(search)}`);
  if (params.page !== undefined)
    parts.push(`page=${params.page}`, `page_size=${REPAIR_PAGE_SIZE}`);
  return parts.join("&");
}

/** Appends the next page without repeating a ticket that moved between requests. */
export function mergePage(previous: RepairRow[], next: RepairRow[]): RepairRow[] {
  const seen = new Set(previous.map((row) => row.id));
  return [...previous, ...next.filter((row) => !seen.has(row.id))];
}

export function agreedPrice(ticket: {
  final_price: number | null;
  estimated_price: number | null;
}): number | null {
  return ticket.final_price ?? ticket.estimated_price;
}

export function remainingOnCustomer(row: {
  final_price: number | null;
  estimated_price: number | null;
  deposits_paid: number;
  paid_net?: number;
}): number | null {
  const agreed = agreedPrice(row);
  const paid = row.paid_net ?? row.deposits_paid;
  return agreed === null ? null : Math.max(agreed - paid, 0);
}

export function detailPaid(ticket: {
  deposits_paid: number;
  final_paid: number;
  refunded: number;
}): number {
  return ticket.deposits_paid + ticket.final_paid - ticket.refunded;
}

function parseUtc(utc: string): Date {
  const iso = /[Zz]$|[+-]\d{2}:?\d{2}$/.test(utc) ? utc : `${utc.replace(" ", "T")}Z`;
  return new Date(iso);
}

/** Cairo wall-clock parts; null when the value or the device's Intl cannot give them. */
function cairoParts(date: Date): { day: string; time: string } | null {
  if (Number.isNaN(date.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Africa/Cairo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date);
    const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
    return {
      day: `${part("year")}-${part("month")}-${part("day")}`,
      time: `${part("hour")}:${part("minute")}`,
    };
  } catch {
    return null;
  }
}

export function formatDateTime(utc: string): string {
  const parts = cairoParts(parseUtc(utc));
  return parts ? `${parts.day} ${parts.time}` : utc.slice(0, 16).replace("T", " ");
}

const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

export function receivedAgoLabel(receivedAt: string, now: number = Date.now()): string {
  const received = cairoParts(parseUtc(receivedAt));
  const today = cairoParts(new Date(now));
  if (!received || !today) return "";
  const days = Math.max(0, Math.round(dayNumber(today.day) - dayNumber(received.day)));
  if (days === 0) return "استُلم اليوم";
  if (days === 1) return "من يوم";
  if (days === 2) return "من يومين";
  return days <= 10 ? `من ${days} أيام` : `من ${days} يوم`;
}

export const ACCESSORY_OPTIONS = ["شريحة", "كفر", "شاحن", "بطارية"] as const;
export const COMMON_FAULTS = ["شاشة", "بطارية", "سوكت شحن", "سماعة", "ميكروفون", "تعليق/سوفت"] as const;

export function accessoryTokens(text: string | null | undefined): string[] {
  return (text ?? "")
    .split(/[،,]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function toggleAccessory(text: string, token: string): string {
  const tokens = accessoryTokens(text);
  const next = tokens.includes(token) ? tokens.filter((part) => part !== token) : [...tokens, token];
  return next.join("، ");
}

export function addFaultToken(text: string, token: string): string {
  const tokens = accessoryTokens(text);
  return tokens.includes(token) ? text : [...tokens, token].join("، ");
}

/** Phone and amount inputs accept Arabic-Indic digits; they are stored as Western digits. */
export function toLatinDigits(value: string): string {
  return value.replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
}

export function appendPatternPoint(code: string, dot: number): string {
  const points = lockPatternPoints(code);
  if (!Number.isInteger(dot) || dot < 1 || dot > 9 || points.includes(dot)) return code;
  return [...points, dot].join("-");
}

export function undoPatternPoint(code: string): string {
  return lockPatternPoints(code).slice(0, -1).join("-");
}

export interface IntakeValues {
  customer_name: string;
  customer_phone: string;
  device_model: string;
  catalog_model_id: number | null;
  fault: string;
  accessories: string;
  lock_type: LockType;
  lock_code: string;
  notes: string;
  /** Typed in pounds; converted to piasters when sent. */
  estimated: string;
}

export const EMPTY_INTAKE: IntakeValues = {
  customer_name: "",
  customer_phone: "",
  device_model: "",
  catalog_model_id: null,
  fault: "",
  accessories: "",
  lock_type: "none",
  lock_code: "",
  notes: "",
  estimated: "",
};

export function isIntakeDirty(values: IntakeValues): boolean {
  return (Object.keys(EMPTY_INTAKE) as Array<keyof IntakeValues>).some(
    (key) => values[key] !== EMPTY_INTAKE[key],
  );
}

/** Field name -> Arabic message; empty when the form can be sent. */
export function validateIntake(values: IntakeValues): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!values.customer_name.trim()) errors.customer_name = "مطلوب";
  if (!values.customer_phone.trim()) errors.customer_phone = "مطلوب";
  if (!values.device_model.trim()) errors.device_model = "مطلوب";
  if (!values.fault.trim()) errors.fault = "مطلوب";
  if (values.estimated.trim() && egpToPiasters(values.estimated) === null)
    errors.estimated = "السعر غير صحيح";
  const code = values.lock_code.trim();
  if (values.lock_type === "pattern") {
    const message = lockPatternError(code);
    if (message) errors.lock_code = message;
  } else if (values.lock_type === "text" && code.length > 32) {
    errors.lock_code = "كود القفل أطول من 32 حرف";
  }
  return errors;
}

export interface IntakeBody {
  request_id: string;
  customer_name: string;
  customer_phone: string;
  device_model: string;
  catalog_model_id?: number | null;
  fault: string;
  accessories?: string;
  lock_type: LockType;
  lock_code?: string;
  notes?: string;
  estimated_price?: number;
}

export function buildIntakeBody(values: IntakeValues, requestId: string): IntakeBody {
  const body: IntakeBody = {
    request_id: requestId,
    customer_name: values.customer_name.trim(),
    customer_phone: values.customer_phone.trim(),
    device_model: values.device_model.trim(),
    fault: values.fault.trim(),
    lock_type: values.lock_type,
  };
  if (values.catalog_model_id != null) body.catalog_model_id = values.catalog_model_id;
  if (values.accessories.trim()) body.accessories = values.accessories.trim();
  if (values.lock_type !== "none" && values.lock_code.trim()) body.lock_code = values.lock_code.trim();
  if (values.notes.trim()) body.notes = values.notes.trim();
  const estimated = values.estimated.trim() ? egpToPiasters(values.estimated) : null;
  if (estimated !== null) body.estimated_price = estimated;
  return body;
}

export function canAcceptDeposit(status: RepairStatus): boolean {
  return status === "received" || status === "in_progress" || status === "ready";
}

/** What may still be taken as a deposit; null when the ticket has no price yet. */
export function depositLimit(agreed: number | null, paid: number): number | null {
  return agreed === null ? null : Math.max(0, agreed - paid);
}

export function validateDeposit(
  text: string,
  limit: number | null,
): { amount: number | null; error: string | null } {
  const amount = egpToPiasters(text);
  if (amount === null || amount <= 0) return { amount: null, error: "اكتب مبلغ عربون صحيح" };
  if (limit !== null && amount > limit)
    return {
      amount: null,
      error: "العربون أكبر من السعر المتفق عليه. اطلب تعديل السعر بموافقة العميل أولًا",
    };
  return { amount, error: null };
}

export function defaultPaymentCode(methods: ReadonlyArray<{ code: string }>): string | null {
  return (methods.find((method) => method.code === "repair") ?? methods[0])?.code ?? null;
}

export type LockInfo =
  | { kind: "none" }
  | { kind: "text"; code: string }
  | { kind: "pattern"; code: string; points: number[] };

export function lockInfo(
  type: LockType | null | undefined,
  code: string | null | undefined,
): LockInfo {
  const value = code?.trim() ?? "";
  if (type === "none" || !value) return { kind: "none" };
  if (type === "pattern" && isValidLockPattern(value))
    return { kind: "pattern", code: value, points: lockPatternPoints(value) };
  return { kind: "text", code: value };
}

/**
 * Rows of the 3×3 grid in child order, so dot 1 is drawn top-RIGHT.
 * Under a forced RTL layout a row already starts on the right.
 */
export function lockGridRows(isRTL: boolean): number[][] {
  const rows = [
    [1, 2, 3],
    [4, 5, 6],
    [7, 8, 9],
  ];
  return isRTL ? rows : rows.map((row) => [...row].reverse());
}


// Catalog helpers moved to ../catalog/logic.ts (shared by repair/phone/purchase forms).
export {
  CATALOG_DEBOUNCE_MS,
  CATALOG_LIMIT,
  CATALOG_QUERY_MAX,
  CATALOG_QUERY_MIN,
  applyCatalogPick,
  applyCatalogTextInput,
  buildCatalogSearchPath,
  canSearchCatalog,
  mapCatalogSuggestions,
  normalizeCatalogQuery,
  shouldApplyCatalogResponse,
  type CatalogSuggestion,
  type CatalogPickState,
} from "../catalog/logic";

export function applyCatalogSelection(values: IntakeValues, item: { model_id: number; label: string }): IntakeValues {
  return { ...values, device_model: item.label, catalog_model_id: item.model_id };
}

export function applyDeviceModelInput(
  values: IntakeValues,
  text: string,
  selectedLabel: string | null,
): { values: IntakeValues; selectedLabel: string | null } {
  const next = toLatinDigits(text);
  const keep = selectedLabel != null && next === selectedLabel;
  return {
    values: { ...values, device_model: next, catalog_model_id: keep ? values.catalog_model_id : null },
    selectedLabel: keep ? selectedLabel : null,
  };
}
