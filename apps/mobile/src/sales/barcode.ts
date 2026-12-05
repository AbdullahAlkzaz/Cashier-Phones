export interface BarcodeScan {
  code: string;
  at: number;
}

export function shouldAcceptBarcodeScan(
  last: BarcodeScan | null,
  code: string,
  now: number,
  windowMs = 1500,
): boolean {
  const normalized = code.trim();
  if (!normalized) return false;
  if (!last) return true;
  if (last.code !== normalized) return true;
  return now - last.at >= windowMs;
}

export function isTabletLayout(width: number): boolean {
  return width >= 768;
}
