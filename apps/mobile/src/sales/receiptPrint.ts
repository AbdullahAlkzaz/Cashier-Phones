/**
 * Receipt printing helpers for the mobile sale flow. Pure: no React, no network.
 * The server prints (POST /print/sales/:id); the phone only asks for it and shows the outcome.
 */

export type PrintStatus = "idle" | "printing" | "sent" | "failed" | "unknown";

const autoPrinted = new Set<number>();

/**
 * True only the first time it is called for a sale id in this app session.
 * The automatic print after a save must never repeat (remount, re-render, reopening the screen).
 * A manual "reprint" never goes through this.
 */
export function claimAutoPrint(saleId: number): boolean {
  if (autoPrinted.has(saleId)) return false;
  autoPrinted.add(saleId);
  return true;
}

/** Test helper only. */
export function resetAutoPrint(): void {
  autoPrinted.clear();
}

export interface PrintOutcome {
  status: "failed" | "unknown";
  message: string;
}

/**
 * Maps a failed print request to what the cashier should see. The sale itself is already saved
 * at this point, so a print failure is never a reason to save again.
 */
export function classifyPrintError(err: unknown): PrintOutcome {
  const e = (err && typeof err === "object" ? err : {}) as {
    status?: number;
    code?: string;
    messageAr?: string;
  };
  // No answer: the printer may or may not have printed. Say so, so the cashier checks the paper first.
  if (e.code === "TIMEOUT" || e.status === 0) {
    return {
      status: "unknown",
      message: "لم نتأكد إن الإيصال اتطبع. شوف الطابعة قبل ما تعيد الطباعة.",
    };
  }
  if (e.status === 403) {
    return { status: "failed", message: "ليس لديك صلاحية طباعة الفواتير." };
  }
  const text = typeof e.messageAr === "string" ? e.messageAr.trim() : "";
  return { status: "failed", message: text || "تعذرت الطباعة." };
}

export interface ReceiptItemLike {
  product_name?: string | null;
  phone_brand?: string | null;
  phone_model?: string | null;
}

export function receiptItemName(item: ReceiptItemLike): string {
  const product = (item.product_name ?? "").trim();
  if (product) return product;
  const phone = [item.phone_brand, item.phone_model]
    .map((part) => (part ?? "").trim())
    .filter(Boolean)
    .join(" ");
  return phone || "صنف";
}

/** The label of the print button for each state. */
export function printButtonLabel(status: PrintStatus): string {
  if (status === "printing") return "جارٍ الطباعة...";
  if (status === "sent") return "طباعة نسخة أخرى";
  if (status === "failed" || status === "unknown") return "إعادة الطباعة";
  return "طباعة الإيصال";
}
