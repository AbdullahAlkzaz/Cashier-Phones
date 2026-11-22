import { Resvg } from "@resvg/resvg-js";
import QRCode from "qrcode";
import {
  FONT_FAMILY,
  rtl,
  escapeXml,
  measureText,
  resvgFontOptions,
  wrapText,
} from "./textLayout.js";
import { CURRENCY, formatPiasters } from "./money.js";
import type { ReceiptData } from "./receiptTypes.js";

export interface Bitmap1 {
  width: number; // dots, multiple of 8
  height: number;
  /** packed rows, MSB first, 1 = black */
  data: Buffer;
}

const MARGIN = 10;
const S = { small: 21, base: 24, title: 28, total: 32, shop: 38 };

type Anchor = "start" | "middle" | "end";

class Canvas {
  readonly parts: string[] = [];
  y = 0;
  constructor(readonly width: number) {}

  text(
    x: number,
    baseline: number,
    value: string,
    size: number,
    anchor: Anchor,
    bold: boolean,
  ) {
    this.parts.push(
      `<text x="${x}" y="${baseline}" text-anchor="${anchor}" ` +
        `font-family="${FONT_FAMILY}" font-size="${size}" font-weight="${bold ? 700 : 400}" fill="#000">` +
        `${escapeXml(rtl(value))}</text>`,
    );
  }

  lineHeight(size: number) {
    return Math.round(size * 1.55);
  }

  /** One text line; align "right" = start of Arabic reading. */
  line(
    value: string,
    size: number,
    align: "right" | "left" | "center",
    bold = false,
  ) {
    const h = this.lineHeight(size);
    const baseline = this.y + Math.round(h * 0.74);
    const x =
      align === "right"
        ? this.width - MARGIN
        : align === "left"
          ? MARGIN
          : this.width / 2;
    const anchor: Anchor =
      align === "right" ? "end" : align === "left" ? "start" : "middle";
    this.text(x, baseline, value, size, anchor, bold);
    this.y += h;
  }

  /** Wrapped paragraph (right aligned or centered). */
  paragraph(
    value: string,
    size: number,
    align: "right" | "center",
    bold = false,
  ) {
    const lines = wrapText(value, this.width - MARGIN * 2, size, bold);
    for (const l of lines) this.line(l, size, align, bold);
  }

  /** Two values on one baseline: right text and left text. */
  pair(rightText: string, leftText: string, size: number, bold = false) {
    const h = this.lineHeight(size);
    const baseline = this.y + Math.round(h * 0.74);
    this.text(this.width - MARGIN, baseline, rightText, size, "end", bold);
    this.text(MARGIN, baseline, leftText, size, "start", bold);
    this.y += h;
  }

  vline(x: number, y1: number, y2: number, w = 2) {
    this.parts.push(`<line x1="${x}" y1="${y1}" x2="${x}" y2="${y2}" stroke="#000" stroke-width="${w}"/>`);
  }

  hline(y: number, w = 2) {
    this.parts.push(`<line x1="${MARGIN}" y1="${y}" x2="${this.width - MARGIN}" y2="${y}" stroke="#000" stroke-width="${w}"/>`);
  }

  gap(h: number) {
    this.y += h;
  }

  rule(dashed = true) {
    const y = this.y + 6;
    this.parts.push(
      `<line x1="${MARGIN}" y1="${y}" x2="${this.width - MARGIN}" y2="${y}" stroke="#000" stroke-width="2"` +
        (dashed ? ` stroke-dasharray="8 6"` : "") +
        `/>`,
    );
    this.y += 14;
  }

  image(dataUri: string, w: number, h: number) {
    const x = Math.round((this.width - w) / 2);
    this.parts.push(
      `<image x="${x}" y="${this.y}" width="${w}" height="${h}" href="${dataUri}"/>`,
    );
    this.y += h;
  }

  rect(x: number, y: number, w: number, h: number) {
    this.parts.push(
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#000"/>`,
    );
  }
}

/** Column widths (right to left): item, qty, unit price, line total. Always sums to the printable width. */
function tableColumns(width: number): { x1: number; x2: number }[] {
  const inner = width - MARGIN * 2;
  const qty = 60;
  const price = Math.round(inner * 0.18);
  const total = Math.round(inner * 0.22);
  const name = inner - qty - price - total;
  const widths = [name, qty, price, total];
  const cols: { x1: number; x2: number }[] = [];
  let right = width - MARGIN;
  for (const w of widths) {
    cols.push({ x1: right - w, x2: right });
    right -= w;
  }
  return cols;
}

/** Largest font size (down to 15) at which `text` fits in `maxWidth`. */
function fitSize(value: string, maxWidth: number, size: number, bold = false): number {
  let s = size;
  while (s > 15 && measureText(value, s, bold) > maxWidth) s -= 1;
  return s;
}

const PAD = 7;
const T = { head: 21, cell: 22, sub: 18 };

function tableHeader(c: Canvas, cols: { x1: number; x2: number }[]) {
  const labels = ["الصنف", "الكمية", "السعر", "الإجمالي"];
  const lh = c.lineHeight(T.head);
  const rowH = lh + PAD;
  const y0 = c.y + 4;
  c.hline(y0);
  labels.forEach((label, i) => {
    const col = cols[i]!;
    const size = fitSize(label, col.x2 - col.x1 - PAD * 2, T.head, true);
    const baseline = y0 + Math.round(PAD / 2) + Math.round(lh * 0.74);
    if (i === 0) c.text(col.x2 - PAD, baseline, label, size, "end", true);
    else c.text((col.x1 + col.x2) / 2, baseline, label, size, "middle", true);
  });
  c.hline(y0 + rowH);
  [cols[0]!.x2, ...cols.map((x) => x.x1)].forEach((x) => c.vline(x, y0, y0 + rowH));
  c.y = y0 + rowH;
}

function tableRow(c: Canvas, cols: { x1: number; x2: number }[], item: ReceiptData["items"][number]) {
  const nameW = cols[0]!.x2 - cols[0]!.x1 - PAD * 2;
  const lh = c.lineHeight(T.cell);
  const subLh = c.lineHeight(T.sub);
  const nameLines = wrapText(item.name, nameW, T.cell, true);
  const subLines: string[] = [];
  if (item.imei) subLines.push(`IMEI: ${item.imei}`);
  if (item.discount > 0) subLines.push(`خصم: ${formatPiasters(item.discount)}`);
  const rowH = PAD + nameLines.length * lh + subLines.length * subLh + Math.round(PAD / 2);
  const y0 = c.y;
  const first = y0 + Math.round(PAD / 2) + Math.round(lh * 0.74);

  nameLines.forEach((line, i) => c.text(cols[0]!.x2 - PAD, first + i * lh, line, T.cell, "end", true));
  subLines.forEach((line, i) =>
    c.text(cols[0]!.x2 - PAD, y0 + Math.round(PAD / 2) + nameLines.length * lh + Math.round(subLh * 0.74) + i * subLh, line, T.sub, "end", false),
  );
  const numbers = [String(item.qty), formatPiasters(item.unitPrice), formatPiasters(item.lineTotal)];
  numbers.forEach((value, k) => {
    const col = cols[k + 1]!;
    const size = fitSize(value, col.x2 - col.x1 - PAD, T.cell, k === 2);
    c.text((col.x1 + col.x2) / 2, first, value, size, "middle", k === 2);
  });
  c.hline(y0 + rowH, 1);
  [cols[0]!.x2, ...cols.map((x) => x.x1)].forEach((x) => c.vline(x, y0, y0 + rowH));
  c.y = y0 + rowH;
}

/** Two-column table (label on the right, value on the left) for repair tickets. */
function infoTable(c: Canvas, width: number, lines: Array<{ label: string; value: string }>) {
  const right = width - MARGIN;
  const left = MARGIN;
  const split = right - Math.round((width - MARGIN * 2) * 0.28);
  const lh = c.lineHeight(T.cell);
  const valueW = split - left - PAD * 2;
  c.hline(c.y + 4);
  c.y += 4;
  for (const line of lines) {
    const valueLines = wrapText(line.value || "-", valueW, T.cell, false);
    const rowH = PAD + valueLines.length * lh + Math.round(PAD / 2);
    const y0 = c.y;
    const first = y0 + Math.round(PAD / 2) + Math.round(lh * 0.74);
    const labelSize = fitSize(line.label, right - split - PAD * 2, T.cell, true);
    c.text(right - PAD, first, line.label, labelSize, "end", true);
    valueLines.forEach((v, i) => c.text(split - PAD, first + i * lh, v, T.cell, "end", false));
    c.hline(y0 + rowH, 1);
    [right, split, left].forEach((x) => c.vline(x, y0, y0 + rowH));
    c.y = y0 + rowH;
  }
}

/** Used parts: name and quantity only. Customer receipts never show part prices. */
function partsTable(c: Canvas, width: number, items: ReceiptData["items"]) {
  const right = width - MARGIN;
  const left = MARGIN;
  const split = left + 110;
  const mid = (left + split) / 2;
  const lh = c.lineHeight(T.cell);
  const headLh = c.lineHeight(T.head);
  const nameW = right - split - PAD * 2;
  const headH = headLh + PAD;
  const y0 = c.y + 4;
  const headBase = y0 + Math.round(PAD / 2) + Math.round(headLh * 0.74);
  c.hline(y0);
  c.text(right - PAD, headBase, "الصنف", T.head, "end", true);
  c.text(mid, headBase, "الكمية", fitSize("الكمية", split - left - PAD * 2, T.head, true), "middle", true);
  c.hline(y0 + headH);
  [right, split, left].forEach((x) => c.vline(x, y0, y0 + headH));
  c.y = y0 + headH;
  for (const item of items) {
    const nameLines = wrapText(item.name, nameW, T.cell, true);
    const rowH = PAD + nameLines.length * lh + Math.round(PAD / 2);
    const y1 = c.y;
    const first = y1 + Math.round(PAD / 2) + Math.round(lh * 0.74);
    nameLines.forEach((line, i) => c.text(right - PAD, first + i * lh, line, T.cell, "end", true));
    c.text(mid, first, String(item.qty), T.cell, "middle", true);
    c.hline(y1 + rowH, 1);
    [right, split, left].forEach((x) => c.vline(x, y1, y1 + rowH));
    c.y = y1 + rowH;
  }
}

const money = (v: number) => `${formatPiasters(v)} ${CURRENCY}`;

export function buildReceiptSvg(
  data: ReceiptData,
  width: number,
): { svg: string; height: number } {
  const c = new Canvas(width);
  const { shop } = data;
  c.gap(10);

  if (data.logoPng && data.logoWidth && data.logoHeight) {
    c.image(
      `data:image/png;base64,${data.logoPng.toString("base64")}`,
      data.logoWidth,
      data.logoHeight,
    );
    c.gap(6);
  }
  if (shop.name) c.paragraph(shop.name, S.shop, "center", true);
  c.gap(4);
  c.rule(false);

  c.line(data.title ?? "فاتورة بيع", S.title, "center", true);
  if (data.number > 0)
    c.pair(`${data.numberLabel ?? "رقم الفاتورة"}: ${data.number}`, data.dateText, S.base);
  else c.line(data.dateText, S.base, "center");
  c.rule();

  if (data.infoLines?.length) {
    infoTable(c, width, data.infoLines);
    c.gap(10);
  }
  if (data.items.length > 0) {
    if (data.itemsTitle) c.line(data.itemsTitle, S.base, "right", true);
    if (data.itemsMode === "qty-only") partsTable(c, width, data.items);
    else {
      const cols = tableColumns(width);
      tableHeader(c, cols);
      for (const item of data.items) tableRow(c, cols, item);
    }
  }
  c.gap(8);

  const showBreakdown = !data.summaryLines && (data.discount > 0 || data.taxRateBp > 0);
  if (showBreakdown) {
    c.pair("الإجمالي قبل الخصم والضريبة", money(data.subtotal), S.base);
    if (data.discount > 0) c.pair("الخصم", money(data.discount), S.base);
    if (data.taxRateBp > 0) {
      const pct = data.taxRateBp / 100;
      c.pair(`الضريبة (${Number.isInteger(pct) ? pct : pct.toFixed(2)}%)`, money(data.tax), S.base);
    }
  }
  for (const l of data.summaryLines ?? [])
    c.pair(l.label, l.value, l.bold ? S.total : S.base, Boolean(l.bold));
  if (!data.summaryLines) c.pair("الإجمالي", money(data.total), S.total, true);
  if (data.summaryLines) {
    // repair receipts list their own lines; no sale payment line
  } else if (data.payments?.length === 1) {
    c.line(`الدفع: ${data.payments[0]!.label}`, S.small, "right");
  } else if (data.payments && data.payments.length > 1) {
    c.line("الدفع:", S.small, "right");
    for (const p of data.payments) c.pair(p.label, money(p.amount), S.small);
  } else {
    c.line("الدفع: نقدًا", S.small, "right");
  }

  if (data.warrantyDays > 0 || shop.warrantyText) {
    c.rule();
    if (data.warrantyDays > 0) c.line(`مدة الضمان: ${data.warrantyDays} يوم`, S.base, "right", true);
    if (shop.warrantyText) c.paragraph(shop.warrantyText, S.small, "right");
  }

  if (shop.qrEnabled && shop.qrValue) {
    c.rule();
    const qr = QRCode.create(shop.qrValue, { errorCorrectionLevel: "M" });
    const n = qr.modules.size;
    const quiet = 2;
    const module = Math.max(2, Math.min(6, Math.floor(220 / (n + quiet * 2))));
    const side = (n + quiet * 2) * module;
    const x0 = Math.round((width - side) / 2);
    const y0 = c.y;
    for (let r = 0; r < n; r++) {
      for (let col = 0; col < n; col++) {
        if (qr.modules.get(r, col))
          c.rect(x0 + (col + quiet) * module, y0 + (r + quiet) * module, module, module);
      }
    }
    c.y += side;
    if (shop.qrCaption) c.paragraph(shop.qrCaption, S.small, "center");
  }

  // Shop contact details close the receipt: address, phones, then the footer line.
  const phones = [shop.phone, shop.phone2].filter(Boolean).join("  -  ");
  if (shop.address || phones || shop.footer) c.rule();
  if (shop.address) c.paragraph(shop.address, S.small, "center");
  if (phones) c.line(phones, S.base, "center");
  if (shop.footer) {
    if (shop.address || phones) c.gap(6);
    c.paragraph(shop.footer, S.base, "center", true);
  }
  c.gap(20);

  const height = Math.ceil(c.y);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect width="${width}" height="${height}" fill="#fff"/>` +
    c.parts.join("") +
    `</svg>`;
  return { svg, height };
}

export function rasterize(svg: string, width: number): { png: Buffer; bitmap: Bitmap1 } {
  const resvg = new Resvg(svg, {
    font: resvgFontOptions(),
    fitTo: { mode: "width", value: width },
    background: "#ffffff",
  });
  const img = resvg.render();
  const { pixels } = img;
  const w = img.width;
  const h = img.height;
  const rowBytes = Math.ceil(w / 8);
  const data = Buffer.alloc(rowBytes * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a = pixels[i + 3]! / 255;
      const lum =
        (0.299 * pixels[i]! + 0.587 * pixels[i + 1]! + 0.114 * pixels[i + 2]!) * a +
        255 * (1 - a);
      if (lum < 140) data[y * rowBytes + (x >> 3)]! |= 0x80 >> (x & 7);
    }
  }
  return { png: img.asPng(), bitmap: { width: w, height: h, data } };
}

export function renderReceipt(data: ReceiptData, width: number) {
  const { svg } = buildReceiptSvg(data, width);
  return { svg, ...rasterize(svg, width) };
}

export { measureText };
