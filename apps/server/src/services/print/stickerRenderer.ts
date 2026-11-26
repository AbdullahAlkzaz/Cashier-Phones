import { escapeXml, measureText, rtl, wrapText, FONT_FAMILY } from "./textLayout.js";
import { rasterize, type Bitmap1 } from "./receiptRenderer.js";

export interface StickerData {
  number: number;
  /** Not printed on the sticker (kept so callers do not need to change). */
  customerName?: string;
  fault: string;
  /** Prepared by prepareLogo(); optional. */
  logoPng?: Buffer;
  logoWidth?: number;
  logoHeight?: number;
}

const M = 12; // outer margin
const GAP = 8;
const lineH = (size: number) => Math.round(size * 1.5);

/** Wide labels put the logo in a side column; narrow ones put it on top. */
export function isWideSticker(width: number, height: number): boolean {
  return width >= 280 && width / height >= 1.2;
}

/** Paper width to pass to prepareLogo (it resizes the logo to 60% of it). */
export function stickerLogoPaperWidth(width: number, height: number): number {
  const target = isWideSticker(width, height) ? Math.round(width * 0.2) : Math.round(width * 0.5);
  return Math.round(target / 0.6);
}

function fitBox(w: number, h: number, maxW: number, maxH: number) {
  const k = Math.min(maxW / w, maxH / h);
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** Largest font size (down to minSize) at which the text fits the box; cuts with "…" as a last resort. */
function fitLines(text: string, maxW: number, maxH: number, bold: boolean, startSize: number, minSize: number) {
  for (let s = startSize; s >= minSize; s--) {
    const lines = wrapText(text, maxW, s, bold);
    if (lines.length * lineH(s) <= maxH) return { lines, size: s };
  }
  const s = minSize;
  const maxLines = Math.max(1, Math.floor(maxH / lineH(s)));
  const lines = wrapText(text, maxW, s, bold);
  if (lines.length <= maxLines) return { lines, size: s };
  const out = lines.slice(0, maxLines);
  let last = out[out.length - 1]!;
  while (last && measureText(`${last}…`, s, bold) > maxW) last = last.slice(0, -1);
  out[out.length - 1] = `${last}…`;
  return { lines: out, size: s };
}

export function buildStickerSvg(data: StickerData, width: number, height: number): string {
  const parts: string[] = [];
  const text = (
    x: number,
    base: number,
    value: string,
    size: number,
    anchor: "start" | "middle" | "end",
    bold: boolean,
  ) =>
    parts.push(
      `<text x="${x}" y="${base}" text-anchor="${anchor}" font-family="${FONT_FAMILY}" font-size="${size}" ` +
        `font-weight="${bold ? 700 : 400}" fill="#000">${escapeXml(rtl(value))}</text>`,
    );

  const logo =
    data.logoPng && data.logoWidth && data.logoHeight
      ? {
          uri: `data:image/png;base64,${data.logoPng.toString("base64")}`,
          w: data.logoWidth,
          h: data.logoHeight,
        }
      : null;
  const wide = isWideSticker(width, height);
  const sideLogo = Boolean(logo) && wide;
  const topLogo = Boolean(logo) && !wide;

  const iconW = sideLogo ? Math.round(width * 0.2) : 0;
  const sepX = sideLogo ? width - M - iconW - 4 : width;
  const contentRight = sideLogo ? sepX - GAP : width - M;
  const bandH = topLogo ? Math.round(height * 0.18) : 0;
  const contentTop = M + (topLogo ? bandH + 4 : 0);

  // Rounded border (remove this line if the printer clips the edges).
  parts.push(
    `<rect x="3" y="3" width="${width - 6}" height="${height - 6}" rx="14" fill="none" stroke="#000" stroke-width="3"/>`,
  );

  const total = height - contentTop - M;
  const h0 = Math.round(total * 0.38);
  const heights = [h0, total - h0];
  const rows = [
    { label: "ID", value: String(data.number), start: 38 },
    { label: "", value: data.fault, start: 26 },
  ];

  let y = contentTop;
  rows.forEach((r, i) => {
    const h = heights[i]!;
    const labelSize = Math.max(14, Math.min(20, Math.round(h * 0.34)));
    const labelText = r.label ? `${r.label}:` : "";
    const labelW = labelText ? measureText(labelText, labelSize, true) : 0;
    if (labelText)
      text(contentRight, y + Math.round(h / 2 + labelSize * 0.36), labelText, labelSize, "end", true);

    // Value sits right next to the label, no background.
    const valueRight = contentRight - (labelText ? labelW + GAP : 0);
    const valueW = Math.max(40, valueRight - M);
    const boxTop = y + 3;
    const boxH = h - 6;
    const fit = fitLines(r.value, valueW - 4, boxH - 4, true, r.start, 12);
    const lh = lineH(fit.size);
    const first = boxTop + Math.round((boxH - fit.lines.length * lh) / 2);
    fit.lines.forEach((line, k) =>
      text(valueRight, first + k * lh + Math.round(lh * 0.74), line, fit.size, "end", true),
    );

    y += h;
    if (i < rows.length - 1)
      parts.push(`<line x1="${M}" y1="${y}" x2="${contentRight}" y2="${y}" stroke="#000" stroke-width="2"/>`);
  });

  if (logo && sideLogo) {
    parts.push(
      `<line x1="${sepX}" y1="${M + 4}" x2="${sepX}" y2="${height - M - 4}" stroke="#000" stroke-width="2"/>`,
    );
    const box = fitBox(logo.w, logo.h, iconW, height - M * 2 - 8);
    const lx = width - M - iconW + Math.round((iconW - box.w) / 2);
    const ly = Math.round((height - box.h) / 2);
    parts.push(`<image x="${lx}" y="${ly}" width="${box.w}" height="${box.h}" href="${logo.uri}"/>`);
  }
  if (logo && topLogo) {
    const box = fitBox(logo.w, logo.h, Math.round(width * 0.5), bandH);
    const lx = Math.round((width - box.w) / 2);
    parts.push(`<image x="${lx}" y="${M}" width="${box.w}" height="${box.h}" href="${logo.uri}"/>`);
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect width="${width}" height="${height}" fill="#fff"/>${parts.join("")}</svg>`
  );
}

export function renderSticker(
  data: StickerData,
  width: number,
  height: number,
): { svg: string; png: Buffer; bitmap: Bitmap1 } {
  const svg = buildStickerSvg(data, width, height);
  return { svg, ...rasterize(svg, width) };
}
