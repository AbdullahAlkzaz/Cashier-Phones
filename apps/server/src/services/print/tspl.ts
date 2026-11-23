import type { Bitmap1 } from "./receiptRenderer.js";

export interface LabelSpec {
  widthMm: number;
  heightMm: number;
  gapMm: number;
}

/** mm -> dots at 203 dpi, rounded to a multiple of 8 (30mm -> 240, 40mm -> 320). */
export function mmToDots(mm: number): number {
  return Math.max(8, Math.round((mm * 203) / 25.4 / 8) * 8);
}

/** Reads label_width_mm / label_height_mm / label_gap_mm from settings. */
export function labelSpec(settings: Record<string, string | undefined>): LabelSpec {
  const num = (key: string, fallback: number) => {
    const v = Number(settings[key]);
    return Number.isFinite(v) && v > 0 ? v : fallback;
  };
  return {
    widthMm: num("label_width_mm", 30),
    heightMm: num("label_height_mm", 40),
    gapMm: num("label_gap_mm", 2),
  };
}

/**
 * Full TSPL job: one label as a BITMAP.
 * Our Bitmap1 uses 1 = black; TSPL BITMAP mode 0 uses 0 = black, so every byte is inverted.
 * If a test print comes out as a negative (white on black), remove the inversion below.
 */
export function labelJob(bitmap: Bitmap1, spec: LabelSpec, copies = 1): Buffer {
  const rowBytes = bitmap.width / 8;
  if (!Number.isInteger(rowBytes)) throw new Error("bitmap width must be a multiple of 8");
  const inverted = Buffer.alloc(bitmap.data.length);
  for (let i = 0; i < inverted.length; i++) inverted[i] = ~bitmap.data[i]! & 0xff;
  const head = Buffer.from(
    `SIZE ${spec.widthMm} mm,${spec.heightMm} mm\r\n` +
      `GAP ${spec.gapMm} mm,0 mm\r\n` +
      `DIRECTION 0\r\n` +
      `CLS\r\n` +
      `BITMAP 0,0,${rowBytes},${bitmap.height},0,`,
    "ascii",
  );
  const tail = Buffer.from(`\r\nPRINT ${Math.max(1, copies)},1\r\n`, "ascii");
  return Buffer.concat([head, inverted, tail]);
}
