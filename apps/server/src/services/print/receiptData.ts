import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { formatCairoDateTime } from "./money.js";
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
