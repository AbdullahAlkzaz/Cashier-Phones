import { formatCompactEGP, formatEGP } from "@cashier/shared";

/** 1,000,000 EGP = 100,000,000 piasters. Below this, keep the exact formatEGP output. */
export const COMPACT_PIASTERS_THRESHOLD = 100_000_000;

export function isCompactEligiblePiasters(piasters: unknown): piasters is number {
  return typeof piasters === "number" && Number.isInteger(piasters);
}

export function shouldCompactPiasters(piasters: number): boolean {
  return isCompactEligiblePiasters(piasters) && Math.abs(piasters) >= COMPACT_PIASTERS_THRESHOLD;
}

export function formatMoneyDisplay(piasters: number, compact: boolean): string {
  if (!isCompactEligiblePiasters(piasters)) return "—";
  if (compact && shouldCompactPiasters(piasters)) return formatCompactEGP(piasters);
  return formatEGP(piasters);
}

export function fullMoneyLabel(piasters: number): string {
  if (!isCompactEligiblePiasters(piasters)) return "—";
  return formatEGP(piasters);
}
