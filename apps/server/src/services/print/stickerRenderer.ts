import { escapeXml, measureText, rtl, wrapText, FONT_FAMILY } from "./textLayout.js";
import { rasterize, type Bitmap1 } from "./receiptRenderer.js";

export interface StickerData {
  number: number;
  customerName: string;
  fault: string;
}

const MARGIN = 8;

/** Wraps to at most `maxLines`; the last line ends with "…" if text was cut. */
function clampLines(text: string, maxWidth: number, size: number, bold: boolean, maxLines: number): string[] {
  const lines = wrapText(text, maxWidth, size, bold);
  if (lines.length <= maxLines) return lines;
  const out = lines.slice(0, Math.max(1, maxLines));
  let last = out[out.length - 1]!;
  while (last && measureText(`${last}…`, size, bold) > maxWidth) last = last.slice(0, -1);
  out[out.length - 1] = `${last}…`;
  return out;
}

export function buildStickerSvg(data: StickerData, width: number, height: number): string {
  const parts: string[] = [];
  const inner = width - MARGIN * 2;
  let y = 6;

  const text = (x: number, base: number, value: string, size: number, anchor: "start" | "middle" | "end", bold: boolean) =>
    parts.push(
      `<text x="${x}" y="${base}" text-anchor="${anchor}" font-family="${FONT_FAMILY}" font-size="${size}" ` +
        `font-weight="${bold ? 700 : 400}" fill="#000">${escapeXml(rtl(value))}</text>`,
    );
  const lh = (size: number) => Math.round(size * 1.45);
  const rule = () => {
    parts.push(`<line x1="${MARGIN}" y1="${y + 3}" x2="${width - MARGIN}" y2="${y + 3}" stroke="#000" stroke-width="2"/>`);
    y += 10;
  };

  // Ticket number, big and centered.
  const numSize = 32;
  text(width / 2, y + Math.round(lh(numSize) * 0.74), `تذكرة رقم ${data.number}`, numSize, "middle", true);
  y += lh(numSize);
  rule();

  // Customer name: up to 2 lines.
  text(width - MARGIN, y + Math.round(lh(18) * 0.74), "العميل", 18, "end", true);
  y += lh(18);
  const nameSize = 24;
  for (const line of clampLines(data.customerName, inner, nameSize, true, 2)) {
    text(width - MARGIN, y + Math.round(lh(nameSize) * 0.74), line, nameSize, "end", true);
    y += lh(nameSize);
  }
  rule();

  // Fault: fills the rest of the label.
  text(width - MARGIN, y + Math.round(lh(18) * 0.74), "العطل", 18, "end", true);
  y += lh(18);
  const faultSize = 22;
  const maxLines = Math.floor((height - y - 4) / lh(faultSize));
  for (const line of clampLines(data.fault, inner, faultSize, false, maxLines)) {
    text(width - MARGIN, y + Math.round(lh(faultSize) * 0.74), line, faultSize, "end", false);
    y += lh(faultSize);
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect width="${width}" height="${height}" fill="#fff"/>${parts.join("")}</svg>`
  );
}

export function renderSticker(data: StickerData, width: number, height: number): { svg: string; png: Buffer; bitmap: Bitmap1 } {
  const svg = buildStickerSvg(data, width, height);
  return { svg, ...rasterize(svg, width) };
}
