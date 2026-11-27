import { escapeXml, measureText, rtl, wrapText, FONT_FAMILY } from "./textLayout.js";
import { rasterize, type Bitmap1 } from "./receiptRenderer.js";

export interface StickerData {
  number: number;
  fault: string;
  /** Prepared by prepareLogo(); optional. */
  logoPng?: Buffer;
  logoWidth?: number;
  logoHeight?: number;
}

export interface StickerRenderOptions {
  /** Calibration test sticker: border at safe-area edge, center crosshair, sticker size. */
  calibration?: boolean;
  calibrationLabel?: string;
}

/** Safe margin on every side; no black pixel may exceed it. Rounded border sits inside. */
export const STICKER_SAFE_MARGIN = 16;
const BORDER_STROKE = 2;
const CONTENT_PAD = 4;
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
/** Extra safety margin subtracted from available width so text never touches borders/separator. */
export const FIT_W_SAFETY = 3;

function fitLines(text: string, maxW: number, maxH: number, bold: boolean, startSize: number, minSize: number) {
  const safeW = Math.max(1, maxW - FIT_W_SAFETY);
  const safeH = Math.max(1, maxH);
  for (let s = startSize; s >= minSize; s--) {
    const lines = wrapText(text, safeW, s, bold);
    if (lines.length * lineH(s) <= safeH) return { lines, size: s };
  }
  const s = minSize;
  const maxLines = Math.max(1, Math.floor(safeH / lineH(s)));
  const lines = wrapText(text, safeW, s, bold);
  if (lines.length <= maxLines) return { lines, size: s };
  const out = lines.slice(0, maxLines);
  let last = out[out.length - 1]!;
  while (last && measureText(`${last}…`, s, bold) > safeW) last = last.slice(0, -1);
  out[out.length - 1] = `${last}…`;
  return { lines: out, size: s };
}

export function buildStickerSvg(
  data: StickerData,
  width: number,
  height: number,
  options: StickerRenderOptions = {},
): string {
  const parts: string[] = [];
  // Centered horizontally; anchor middle. `x` is computed per content area.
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

  const safeLeft = STICKER_SAFE_MARGIN;
  const safeRight = width - STICKER_SAFE_MARGIN;
  const safeTop = STICKER_SAFE_MARGIN;
  const safeBottom = height - STICKER_SAFE_MARGIN;
  const safeW = Math.max(1, safeRight - safeLeft);
  const safeH = Math.max(1, safeBottom - safeTop);

  // Rounded border inside safe area; stroke fully visible.
  const borderX = safeLeft + BORDER_STROKE;
  const borderY = safeTop + BORDER_STROKE;
  const borderW = Math.max(1, safeW - BORDER_STROKE * 2);
  const borderH = Math.max(1, safeH - BORDER_STROKE * 2);
  parts.push(
    `<rect x="${borderX}" y="${borderY}" width="${borderW}" height="${borderH}" rx="10" fill="none" ` +
      `stroke="#000" stroke-width="${BORDER_STROKE}"/>`,
  );

  const innerLeft = safeLeft + BORDER_STROKE + CONTENT_PAD;
  const innerRight = safeRight - BORDER_STROKE - CONTENT_PAD;
  const innerTop = safeTop + BORDER_STROKE + CONTENT_PAD;
  const innerBottom = safeBottom - BORDER_STROKE - CONTENT_PAD;
  const innerW = Math.max(1, innerRight - innerLeft);
  const innerH = Math.max(1, innerBottom - innerTop);

  const logo =
    data.logoPng && data.logoWidth && data.logoHeight
      ? { uri: `data:image/png;base64,${data.logoPng.toString("base64")}`, w: data.logoWidth, h: data.logoHeight }
      : null;
  const wide = isWideSticker(width, height);
  const sideLogo = Boolean(logo) && wide;
  const topLogo = Boolean(logo) && !wide;

  const iconW = sideLogo ? Math.min(Math.round(width * 0.2), Math.max(1, innerW - 40)) : 0;
  const sepX = innerRight - iconW - GAP;
  const textLeft = innerLeft;
  // Reserve a gap on the text side of the separator so text never touches the line next to the logo.
  const textRight = sideLogo ? sepX - GAP : innerRight;
  const textW = Math.max(1, textRight - textLeft);
  const cx = (textLeft + textRight) / 2;

  // Optional logo: wide => side column, narrow => top. Centered.
  const maxLogoH = topLogo ? Math.min(Math.round(innerH * 0.18), innerW) : 0;

  // Ticket number + fault only (no customer name, no lock code). Keep sticker content as-is.
  const idText = `ID: ${data.number}`;
  const idMaxH = Math.max(12, Math.min(Math.round(innerH * 0.34), innerH));
  const idFit = fitLines(idText, textW - 4, idMaxH, true, 38, 12);
  const idLh = lineH(idFit.size);
  const idH = idFit.lines.length * idLh;

  const topLogoH = topLogo ? maxLogoH : 0;
  const faultMaxH = Math.max(12, innerH - idH - GAP - (topLogo ? topLogoH + GAP : 0));
  const faultFit = fitLines(data.fault || "-", textW - 4, faultMaxH, true, 26, 12);
  const faultLh = lineH(faultFit.size);
  const faultH = faultFit.lines.length * faultLh;

  const totalH = (topLogo ? topLogoH + GAP : 0) + idH + GAP + faultH;
  const contentTop = innerTop + Math.max(0, Math.round((innerH - totalH) / 2));

  let y = contentTop;
  if (topLogo && logo) {
    const box = fitBox(logo.w, logo.h, Math.round(textW * 0.5), topLogoH);
    parts.push(`<image x="${cx - box.w / 2}" y="${y}" width="${box.w}" height="${box.h}" href="${logo.uri}"/>`);
    y += topLogoH + GAP;
  }

  // ID centered horizontally; group vertically centered inside safe area.
  const idTop = y;
  idFit.lines.forEach((line, k) => text(cx, idTop + k * idLh + Math.round(idLh * 0.74), line, idFit.size, "middle", true));
  y = idTop + idH + GAP;

  // Fault centered horizontally; group vertically centered inside safe area.
  const faultTop = y;
  faultFit.lines.forEach((line, k) => text(cx, faultTop + k * faultLh + Math.round(faultLh * 0.74), line, faultFit.size, "middle", true));

  if (sideLogo && logo) {
    const box = fitBox(logo.w, logo.h, iconW, innerH);
    const lx = innerRight - iconW + Math.round((iconW - box.w) / 2);
    const ly = innerTop + Math.round((innerH - box.h) / 2);
    parts.push(`<line x1="${sepX}" y1="${innerTop + 4}" x2="${sepX}" y2="${innerBottom - 4}" stroke="#000" stroke-width="2"/>`);
    parts.push(`<image x="${lx}" y="${ly}" width="${box.w}" height="${box.h}" href="${logo.uri}"/>`);
  }

  if (options.calibration) {
    // Border at safe-area edge (fully inside sticker), hairline, no fill.
    parts.push(
      `<rect x="${safeLeft + 0.5}" y="${safeTop + 0.5}" width="${Math.max(1, safeW - 1)}" height="${Math.max(1, safeH - 1)}" ` +
        `fill="none" stroke="#000" stroke-width="1"/>`,
    );
    const ccx = width / 2;
    const ccy = height / 2;
    parts.push(`<line x1="${ccx - 8}" y1="${ccy}" x2="${ccx + 8}" y2="${ccy}" stroke="#000" stroke-width="1"/>`);
    parts.push(`<line x1="${ccx}" y1="${ccy - 8}" x2="${ccx}" y2="${ccy + 8}" stroke="#000" stroke-width="1"/>`);
    const sizeText = options.calibrationLabel ?? `${width}x${height}`;
    text(ccx, safeBottom - 3, sizeText, 12, "middle", false);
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
  options: StickerRenderOptions = {},
): { svg: string; png: Buffer; bitmap: Bitmap1 } {
  const svg = buildStickerSvg(data, width, height, options);
  return { svg, ...rasterize(svg, width) };
}
