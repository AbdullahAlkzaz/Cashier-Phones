import { formatEGP } from "@cashier/shared";

/** Same three meanings as the desktop: no limit, blocked (0) and a fixed limit. */
export function creditLimitNote(limit: number | null | undefined): { text: string; blocked: boolean } {
  if (limit === null || limit === undefined) return { text: "بدون حد للدين", blocked: false };
  if (limit === 0) return { text: "ممنوع الآجل", blocked: true };
  return { text: `حد الدين ${formatEGP(limit)}`, blocked: false };
}

/** What the customer owes (positive) or is owed (negative); null when the server did not send a balance. */
export function balanceNote(
  remaining: number | undefined,
): { text: string; tone: "debt" | "credit" | "none" } | null {
  if (typeof remaining !== "number") return null;
  if (remaining > 0) return { text: `عليه ${formatEGP(remaining)}`, tone: "debt" };
  if (remaining < 0) return { text: `له ${formatEGP(Math.abs(remaining))}`, tone: "credit" };
  return { text: "لا يوجد رصيد", tone: "none" };
}
