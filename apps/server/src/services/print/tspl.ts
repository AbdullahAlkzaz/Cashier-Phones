import type { Bitmap1 } from "./receiptRenderer.js";

export interface LabelSpec {
  widthMm: number;
  heightMm: number;
  gapMm: number;
  /** TSPL density 0..15. Default 8. */
  density: number;
  /** TSPL speed. Default 4. */
  speed: number;
  /** TSPL direction 0 | 1. Default 0. */
  direction: 0 | 1;
  /** Signed dots. Safe for negatives; applied via TSPL REFERENCE. Range enforced at settings. */
  offsetX: number;
  offsetY: number;
}

/** mm -> dots at 203 dpi, rounded to a multiple of 8 (30mm -> 240, 40mm -> 320). */
export function mmToDots(mm: number): number {
  return Math.max(8, Math.round((mm * 203) / 25.4 / 8) * 8);
}

const num = (value: unknown, fallback: number): number => {
  const v = Number(value);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};

/** integer with signed default. */
export function intNum(value: unknown, fallback: number, min?: number, max?: number): number {
  const v = Number(value);
  if (!Number.isInteger(v)) return fallback;
  if (min !== undefined && v < min) return fallback;
  if (max !== undefined && v > max) return fallback;
  return v;
}

/** 0/1 only. */
export function directionNum(value: unknown, fallback: 0 | 1 = 0): 0 | 1 {
  return value === 1 || value === "1" ? 1 : value === 0 || value === "0" ? 0 : fallback;
}

/** Label gap between stickers, mm. Range 1..10. Sent GAP never below 1 mm (and never below the configured real gap). */
export const GAP_MIN_MM = 1;
export const GAP_MAX_MM = 10;
export const GAP_DEFAULT_MM = 2;

export function clampGapMm(value: number): number {
  if (!Number.isFinite(value)) return GAP_DEFAULT_MM;
  return Math.min(GAP_MAX_MM, Math.max(GAP_MIN_MM, value));
}

/**
 * Reads label_* settings. Missing/invalid values fall back to documented defaults.
 * label_width_mm/label_height_mm/label_gap_mm; label_density=8; label_speed=4; label_direction=0;
 * label_offset_x/label_offset_y=0 signed dots.
 */
export function labelSpec(settings: Record<string, string | undefined>): LabelSpec {
  return {
    widthMm: num(settings.label_width_mm, 30),
    heightMm: num(settings.label_height_mm, 40),
    gapMm: clampGapMm(num(settings.label_gap_mm, GAP_DEFAULT_MM)),
    density: intNum(settings.label_density, 8, 0, 15),
    speed: intNum(settings.label_speed, 4, 1, 6),
    direction: directionNum(settings.label_direction, 0),
    offsetX: intNum(settings.label_offset_x, 0, -80, 80),
    offsetY: intNum(settings.label_offset_y, 0, -80, 80),
  };
}

/**
 * Full TSPL job: one label as a BITMAP.
 * Our Bitmap1 uses 1 = black; TSPL BITMAP mode 0 uses 0 = black, so every byte is inverted.
 * If a test print comes out as a negative (white on black), remove the inversion below.
 * Header order is strict: SIZE, then GAP (from settings, never below the real gap / 1 mm), then HOME
 * (re-sync label origin with the gap sensor), then DENSITY/SPEED/DIRECTION/REFERENCE/CLS.
 * Offsets use TSPL REFERENCE (safe for negatives) + BITMAP 0,0. Exactly one PRINT 1,1.
 */
export function labelJob(bitmap: Bitmap1, spec: LabelSpec, copies = 1): Buffer {
  const rowBytes = bitmap.width / 8;
  if (!Number.isInteger(rowBytes)) throw new Error("bitmap width must be a multiple of 8");
  const inverted = Buffer.alloc(bitmap.data.length);
  for (let i = 0; i < inverted.length; i++) inverted[i] = ~bitmap.data[i]! & 0xff;
  const gapMm = clampGapMm(spec.gapMm);
  const head = Buffer.from(
    `SIZE ${spec.widthMm} mm,${spec.heightMm} mm\r\n` +
      `GAP ${gapMm} mm,0 mm\r\n` +
      `HOME\r\n` +
      `DENSITY ${spec.density}\r\n` +
      `SPEED ${spec.speed}\r\n` +
      `DIRECTION ${spec.direction}\r\n` +
      `REFERENCE ${spec.offsetX},${spec.offsetY}\r\n` +
      `CLS\r\n` +
      `BITMAP 0,0,${rowBytes},${bitmap.height},0,`,
    "ascii",
  );
  // Scope is single print: always one copy, one set. `copies` kept for API compatibility but forced to 1.
  void copies;
  const tail = Buffer.from(`\r\nPRINT 1,1\r\n`, "ascii");
  return Buffer.concat([head, inverted, tail]);
}

/**
 * TSPL calibration job: re-measure label length + gap once with the gap sensor (GAPDETECT).
 * Sent once on demand ("معايرة الورق"); it prints nothing and does not emit a PRINT command.
 * Keep the print job itself free of repeated calibration; HOME in labelJob re-syncs origin each time.
 */
export function calibrationJob(spec: Pick<LabelSpec, "widthMm" | "heightMm" | "gapMm">): Buffer {
  const gapMm = clampGapMm(spec.gapMm);
  return Buffer.from(
    `SIZE ${spec.widthMm} mm,${spec.heightMm} mm\r\n` +
      `GAP ${gapMm} mm,0 mm\r\n` +
      `GAPDETECT\r\n`,
    "ascii",
  );
}
