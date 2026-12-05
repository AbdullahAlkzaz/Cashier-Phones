import {
  Ban,
  CheckCircle2,
  Inbox,
  List,
  PackageCheck,
  Smartphone,
  Wrench,
} from "lucide-react";
import type { LockType } from "@cashier/shared";
import type { TabItem } from "../../components/Tabs";
import type { ApiRequestError } from "../../lib/api";
import {
  serverErrorsToFormErrors,
} from "../../components/forms/serverErrors";
import {
  useFormValidation,
  type FieldSpec,
} from "../../components/forms/useFormValidation";
import { formatAmountNumber } from "../../components/ui";

export type Status = "received" | "in_progress" | "ready" | "delivered" | "cancelled";
export type Paged<T> = { items: T[]; page: number; page_size: number; total: number };
export type Row = {
  id: number;
  number: number;
  customer_name: string;
  customer_phone: string;
  device_model: string;
  fault: string;
  status: Status;
  estimated_price: number | null;
  final_price: number | null;
  received_at: string;
  deposits_paid: number;
  /** Deposits + final payment − refunds. Absent in older payloads: fall back to deposits_paid. */
  paid_net?: number;
};
export type RepairStats = { count: number; due: number; held: number };
export type Part = {
  id: number;
  source: "stock" | "customer" | "external";
  product_id: number | null;
  product_name: string | null;
  description: string | null;
  qty: number;
  unit_price: number;
  unit_cost?: number;
  cost_total?: number;
  non_returnable: number;
  voided_at: string | null;
};
export type Payment = {
  id: number;
  type: "deposit" | "final" | "refund";
  amount: number;
  paid_at: string;
  /** Present when the server includes the cashbox/wallet of the payment. */
  method_name?: string | null;
  method?: string | null;
  account_name?: string | null;
};
export type PriceRequest = {
  id: number;
  old_price: number | null;
  new_price: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  requested_at: string;
  decision_channel: string | null;
};
export type Detail = Row & {
  accessories: string | null;
  lock_code: string | null;
  lock_type: LockType;
  notes: string | null;
  ready_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  refunded: number;
  final_paid: number;
  parts_price: number;
  /** Present only when the server knows the caller is the owner. */
  parts_cost?: number;
  profit?: number | null;
  parts: Part[];
  payments: Payment[];
  price_requests: PriceRequest[];
};
export type ProductRow = {
  id: number;
  name: string;
  sale_price: number;
  qty?: number;
};

export type Panel = null | "edit" | "deposit" | "deliver" | "cancel" | "price";

export const STATUS_LABEL: Record<Status, string> = {
  received: "مستلم",
  in_progress: "تحت الصيانة",
  ready: "جاهز للتسليم",
  delivered: "مسلّم",
  cancelled: "ملغاة",
};

/** Big, calm badges: received = blue-grey, working = blue, ready = green, done/cancelled = neutral. */
export const STATUS_BADGE: Record<Status, string> = {
  received: "bg-sky-50 text-sky-800 ring-sky-200",
  in_progress: "bg-blue-50 text-blue-700 ring-blue-200",
  ready: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  delivered: "bg-slate-100 text-slate-600 ring-slate-200",
  cancelled: "bg-slate-100 text-slate-500 ring-slate-200",
};
export const STATUS_DOT: Record<Status, string> = {
  received: "bg-sky-500",
  in_progress: "bg-blue-600",
  ready: "bg-emerald-500",
  delivered: "bg-slate-400",
  cancelled: "bg-slate-400",
};

export const REPAIR_TABS: TabItem[] = [
  { key: "open", label: "المفتوحة", icon: Inbox },
  { key: "work", label: "مستلمة + قيد الصيانة", icon: Wrench },
  { key: "received", label: "مستلمة", icon: Smartphone },
  { key: "in_progress", label: "قيد الصيانة", icon: Wrench },
  { key: "ready", label: "جاهزة", icon: CheckCircle2 },
  { key: "delivered", label: "مسلّمة", icon: PackageCheck },
  { key: "cancelled", label: "ملغاة", icon: Ban },
  { key: "all", label: "الكل", icon: List },
];
export const TAB_RULES: Record<string, string> = { work: "action.repair.work" };

/** Progress order of an open ticket; cancelled tickets show their own banner instead. */
export const PROGRESS_STEPS = [
  { key: "received", label: "مستلم" },
  { key: "in_progress", label: "تحت الصيانة" },
  { key: "ready", label: "جاهز" },
  { key: "delivered", label: "مسلّم" },
] as const;

export const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
export const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && "messageAr" in error && typeof error.messageAr === "string"
    ? error.messageAr
    : fallback;

/** "12.5" -> 1250 piasters, without floating point. null when empty or invalid. */
export function parseEGP(value: string): number | null {
  const s = value.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole = "0", frac = ""] = s.split(".");
  const n = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  return Number.isSafeInteger(n) ? n : null;
}
export function egpText(piasters: number | null | undefined): string {
  if (piasters === null || piasters === undefined) return "";
  return formatAmountNumber(piasters, "western", false);
}
/** Phone/amount inputs accept Arabic-Indic digits; stored as Western digits. */
export const toLatinDigits = (v: string) =>
  v.replace(/[٠-٩]/g, (d) => String("0123456789".charAt("٠١٢٣٤٥٦٧٨٩".indexOf(d))));

export const TICKET_SPECS: FieldSpec[] = [
  { id: "customer_name", label: "اسم العميل" },
  { id: "customer_phone", label: "رقم التليفون" },
  { id: "device_model", label: "موديل الجهاز" },
  { id: "fault", label: "العطل" },
  { id: "lock_code", label: "كود القفل" },
  { id: "estimated_price", label: "السعر التقديري (ج)" },
  { id: "final_price", label: "السعر النهائي (ج)" },
];

/** Maps an API error to field errors; keeps a fallback message when the server
 * does not return a VALIDATION fields list. */
export function applyServerErrors(
  form: ReturnType<typeof useFormValidation>,
  specs: FieldSpec[],
  e: unknown,
): boolean {
  const errs = serverErrorsToFormErrors(e as ApiRequestError, specs);
  if (errs.length) {
    form.setErrors(errs);
    form.focusFirst();
    return true;
  }
  return false;
}

export const areaClass =
  "w-full min-h-[84px] px-3.5 py-2.5 rounded-xl border border-line bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/40 focus:border-brand";

/** Agreed price: the final price when set, otherwise the estimate. */
export function agreedPrice(ticket: {
  final_price: number | null;
  estimated_price: number | null;
}): number | null {
  return ticket.final_price ?? ticket.estimated_price;
}

/** Remaining on the customer for open tickets, or null when no price is set. */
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

/** Cairo calendar day (YYYY-MM-DD) of a stored UTC timestamp. */
export function cairoDayOf(utc: string): string | null {
  const iso = /[Zz]|[+-]\d{2}:?\d{2}$/.test(utc) ? utc : `${utc.replace(" ", "T")}Z`;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return /^\d{4}-\d{2}-\d{2}/.test(utc) ? utc.slice(0, 10) : null;
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

const utcDay = (day: string): number => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return match
    ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : Number.NaN;
};

/** Whole days since the device was received, against the Cairo clock. */
export function daysSinceReceived(receivedAt: string, now: number = Date.now()): number | null {
  const received = cairoDayOf(receivedAt);
  if (!received) return null;
  const from = utcDay(received);
  const today = new Date(now);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(today);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  const to = utcDay(`${part("year")}-${part("month")}-${part("day")}`);
  if (Number.isNaN(from) || Number.isNaN(to)) return null;
  return Math.max(0, Math.round((to - from) / 86_400_000));
}

/** "استُلم اليوم" / "من يوم" / "من يومين" / "من 5 أيام". */
export function receivedAgoLabel(receivedAt: string, now: number = Date.now()): string {
  const days = daysSinceReceived(receivedAt, now);
  if (days === null) return "";
  if (days === 0) return "استُلم اليوم";
  if (days === 1) return "من يوم";
  if (days === 2) return "من يومين";
  return days <= 10 ? `من ${days} أيام` : `من ${days} يوم`;
}

/** Cashbox/wallet of a payment when the server includes it. */
export function paymentMethodLabel(payment: Payment): string | null {
  return payment.method_name ?? payment.method ?? payment.account_name ?? null;
}

/** Adds/removes one accessory token from the free-text field. */
export function toggleAccessory(text: string, token: string): string {
  const tokens = text
    .split(/[،,]/)
    .map((part) => part.trim())
    .filter(Boolean);
  const next = tokens.includes(token)
    ? tokens.filter((part) => part !== token)
    : [...tokens, token];
  return next.join("، ");
}

export function accessoryTokens(text: string | null | undefined): string[] {
  return (text ?? "")
    .split(/[،,]/)
    .map((part) => part.trim())
    .filter(Boolean);
}
