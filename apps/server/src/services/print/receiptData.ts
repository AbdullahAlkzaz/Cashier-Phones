import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { paymentAccountLabel } from "@cashier/shared";
import { CURRENCY, formatCairoDateTime, formatPiasters } from "./money.js";
import type { ReceiptData, ReceiptItem } from "./receiptTypes.js";

export type Settings = Record<string, string | undefined>;
export type Row = Record<string, unknown>;

const DEFAULT_PAPER_DOTS = 576;

/** receipt_paper_dots -> a usable width: multiple of 8, 256..832. */
export function paperDots(settings: Settings): number {
  const n = Math.floor(Number(settings.receipt_paper_dots ?? DEFAULT_PAPER_DOTS) / 8) * 8;
  return Number.isFinite(n) && n >= 256 && n <= 832 ? n : DEFAULT_PAPER_DOTS;
}

const int = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
};
export const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const firstText = (row: Row, keys: string[]): string => {
  for (const k of keys) {
    const t = str(row[k]);
    if (t) return t;
  }
  return "";
};

/** Pure mapping: settings + sale detail -> what the renderer needs. */
export function toReceiptData(settings: Settings, sale: Row): ReceiptData {
  const rawItems = Array.isArray(sale.items) ? (sale.items as Row[]) : [];
  const items: ReceiptItem[] = rawItems.map((it) => {
    const imei = firstText(it, ["imei", "phone_imei"]);
    const phoneName = [str(it.phone_brand), str(it.phone_model)].filter(Boolean).join(" ");
    return {
      name: firstText(it, ["product_name", "description", "name"]) || phoneName || "صنف",
      imei: imei || undefined,
      qty: Math.max(1, int(it.qty, 1)),
      unitPrice: int(it.unit_price),
      discount: int(it.discount),
      lineTotal: int(it.line_total),
    };
  });
  const rawPayments = Array.isArray(sale.payments) ? (sale.payments as Row[]) : [];
  const payments = rawPayments
    .map((p) => ({
      label: paymentAccountLabel({
        code: str(p.account) || undefined,
        name: str(p.name) || undefined,
        type: str(p.type) || undefined,
      }),
      amount: int(p.amount),
    }))
    .filter((p) => p.amount > 0);
  const paid = payments.reduce((sum, p) => sum + p.amount, 0);
  const remaining = Math.max(0, int(sale.total) - paid);
  const summaryLines = remaining > 0
    ? [
        { label: "الإجمالي", value: egp(int(sale.total)), bold: true },
        ...payments.map((p) => ({ label: p.label, value: egp(p.amount) })),
        { label: "المدفوع", value: egp(paid), bold: true },
        { label: "الباقي", value: egp(remaining), bold: true },
      ]
    : undefined;
  return {
    shop: {
      name: str(settings.shop_name),
      phone: str(settings.shop_phone),
      phone2: str(settings.shop_phone2),
      address: str(settings.shop_address),
      footer: str(settings.receipt_footer),
      warrantyText: str(settings.warranty_text),
      qrEnabled: settings.qr_enabled === "1",
      qrValue: str(settings.qr_value),
      qrCaption: str(settings.qr_caption),
    },
    title: str(sale.title) || undefined,
    number: int(sale.number),
    dateText: formatCairoDateTime(str(sale.created_at) || str(sale.invoice_date)),
    items,
    subtotal: int(sale.subtotal),
    discount: int(sale.discount),
    taxRateBp: int(sale.tax_rate_bp),
    tax: int(sale.tax),
    total: int(sale.total),
    warrantyDays: int(sale.warranty_days),
    payments: payments.length ? payments : undefined,
    summaryLines,
  };
}

/** Logo is optional: any failure just prints the receipt without it. */
export async function prepareLogo(
  logoPath: string,
  imageDir: string | undefined,
  paperWidth: number,
): Promise<Pick<ReceiptData, "logoPng" | "logoWidth" | "logoHeight">> {
  if (!logoPath) return {};
  try {
    const candidates = path.isAbsolute(logoPath)
      ? [logoPath]
      : [
          ...(imageDir ? [path.join(imageDir, logoPath), path.join(imageDir, "..", logoPath)] : []),
          path.resolve(logoPath),
        ];
    const file = candidates.find((p) => fs.existsSync(p));
    if (!file) return {};
    const { data, info } = await sharp(file)
      .flatten({ background: "#ffffff" })
      .resize({
        width: Math.round(paperWidth * 0.6),
        height: 130,
        fit: "inside",
        withoutEnlargement: true,
      })
      .greyscale()
      .threshold(165)
      .png()
      .toBuffer({ resolveWithObject: true });
    return { logoPng: data, logoWidth: info.width, logoHeight: info.height };
  } catch {
    return {};
  }
}


/** Fake invoice for the "print test page" button in Settings. Uses the real shop settings. */
export function buildTestSale(): Row {
  return {
    title: "طباعة تجريبية",
    number: 0,
    created_at: new Date().toISOString(),
    subtotal: 150000,
    discount: 0,
    tax_rate_bp: 0,
    tax: 0,
    total: 150000,
    warranty_days: 0,
    items: [
      { product_name: "صنف تجريبي بسعر 500", qty: 2, unit_price: 50000, discount: 0, line_total: 100000 },
      { phone_brand: "Samsung", phone_model: "Galaxy A15 أسود", imei: "356938035643809", qty: 1, unit_price: 50000, discount: 0, line_total: 50000 },
    ],
  };
}

const egp = (v: number): string => `${formatPiasters(v)} ${CURRENCY}`;
const maybeInt = (v: unknown): number | null =>
  v === null || v === undefined ? null : int(v);

/**
 * Repair ticket -> customer receipt. One sheet: device details, used parts (name and
 * quantity only), and the account (agreed price, paid, remaining).
 * Never includes the lock code, part prices, costs, warranty text or QR.
 */
export function toRepairReceiptData(settings: Settings, ticket: Row): ReceiptData {
  const status = str(ticket.status);
  const price = maybeInt(ticket.final_price) ?? maybeInt(ticket.estimated_price);
  const paid = int(ticket.deposits_paid) - int(ticket.refunded) + int(ticket.final_paid);

  const rawParts = Array.isArray(ticket.parts) ? (ticket.parts as Row[]) : [];
  const partItems: ReceiptItem[] = rawParts
    .filter((part) => !part.voided_at)
    .map((part) => ({
      name: firstText(part, ["product_name", "description"]) || "قطعة",
      qty: Math.max(1, int(part.qty, 1)),
      unitPrice: 0,
      discount: 0,
      lineTotal: 0,
    }));

  const infoLines = [
    { label: "العميل", value: str(ticket.customer_name) },
    { label: "التليفون", value: str(ticket.customer_phone) },
    { label: "الجهاز", value: str(ticket.device_model) },
    { label: "العطل", value: str(ticket.fault) },
  ];
  const accessories = str(ticket.accessories);
  if (accessories) infoLines.push({ label: "الملحقات", value: accessories });

  const summaryLines: Array<{ label: string; value: string; bold?: boolean }> = [];
  const approved = (Array.isArray(ticket.price_requests) ? (ticket.price_requests as Row[]) : []).filter(
    (request) => request.status === "approved",
  );
  const original = approved.length > 0 ? maybeInt(approved[0]!.old_price) : null;
  if (price !== null && original !== null && original !== price) {
    summaryLines.push({ label: "السعر الأصلي", value: egp(original) });
    summaryLines.push({ label: "السعر بعد التعديل", value: egp(price) });
  } else if (price !== null) summaryLines.push({ label: "السعر المتفق عليه", value: egp(price) });
  else summaryLines.push({ label: "السعر", value: "يُحدد بعد الفحص" });
  summaryLines.push({ label: "المدفوع", value: egp(paid) });
  if (price !== null)
    summaryLines.push({ label: "المتبقي", value: egp(Math.max(price - paid, 0)), bold: true });

  const when = status === "delivered" ? str(ticket.delivered_at) : str(ticket.received_at);
  return {
    shop: {
      name: str(settings.shop_name),
      phone: str(settings.shop_phone),
      phone2: str(settings.shop_phone2),
      address: str(settings.shop_address),
      footer: str(settings.receipt_footer),
      warrantyText: "",
      qrEnabled: settings.qr_enabled === "1",
      qrValue: str(settings.qr_value),
      qrCaption: str(settings.qr_caption),
    },
    title: status === "delivered" ? "إيصال تسليم صيانة" : "إيصال استلام صيانة",
    numberLabel: "رقم التذكرة",
    number: int(ticket.number),
    dateText: formatCairoDateTime(when || str(ticket.received_at)),
    items: partItems,
    itemsMode: "qty-only",
    itemsTitle: "القطع المستخدمة",
    subtotal: 0,
    discount: 0,
    taxRateBp: 0,
    tax: 0,
    total: 0,
    warrantyDays: 0,
    infoLines,
    summaryLines,
  };
}

/** Collection receipt: no QR, no warranty, no item prices — just who paid and what is left. */
export function toCustomerCollectionReceiptData(
  settings: Settings,
  collection: Row,
  remainingAfter: number,
): ReceiptData {
  const infoLines = [
    { label: "العميل", value: str(collection.customer_name) },
    { label: "التليفون", value: str(collection.customer_phone) },
    { label: "الوسيلة", value: str(collection.account_name) || "نقدي" },
  ];
  const summaryLines = [
    { label: "المبلغ المحصّل", value: egp(int(collection.amount)), bold: true },
    { label: "باقي العميل", value: egp(Math.max(0, int(remainingAfter))) },
  ];
  return {
    shop: {
      name: str(settings.shop_name),
      phone: str(settings.shop_phone),
      phone2: str(settings.shop_phone2),
      address: str(settings.shop_address),
      footer: str(settings.receipt_footer),
      warrantyText: "",
      qrEnabled: false,
      qrValue: "",
      qrCaption: "",
    },
    title: "إيصال تحصيل",
    numberLabel: "رقم الإيصال",
    number: int(collection.id),
    dateText: formatCairoDateTime(str(collection.at)),
    items: [],
    itemsMode: "qty-only",
    subtotal: 0,
    discount: 0,
    taxRateBp: 0,
    tax: 0,
    total: 0,
    warrantyDays: 0,
    infoLines,
    summaryLines,
  };
}
