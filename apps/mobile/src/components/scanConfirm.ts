/** A barcode read while the scanner waits for the user to confirm it. */
export interface HeldScan {
  code: string;
  readAt: number;
}

/** A code has to be confirmed within this window, otherwise it is dropped. */
export const SCAN_HOLD_MS = 1200;

/**
 * Keeps the latest normalised code read by the camera. A read that normalises to
 * an empty string changes nothing (`null`), so the shown code stays valid.
 */
export function holdScan(
  raw: string,
  now: number,
  normalize: (text: string) => string,
): HeldScan | null {
  const code = normalize(raw);
  if (!code) return null;
  return { code, readAt: now };
}

export interface HeldScanView {
  /** The code to show, or "" when nothing was read or the read has expired. */
  code: string;
  valid: boolean;
  canConfirm: boolean;
}

/**
 * What the confirm bar shows right now. A read older than `ttlMs` is treated as
 * gone (the camera saw nothing new), which also disables the confirm button.
 */
export function heldScanView(
  held: HeldScan | null,
  now: number,
  validate: (code: string) => boolean,
  ttlMs: number = SCAN_HOLD_MS,
): HeldScanView {
  if (!held) return { code: "", valid: false, canConfirm: false };
  if (now - held.readAt >= ttlMs) return { code: "", valid: false, canConfirm: false };
  const valid = validate(held.code);
  return { code: held.code, valid, canConfirm: valid };
}
