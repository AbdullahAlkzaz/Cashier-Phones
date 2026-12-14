/**
 * Repair printing helpers (receipt + sticker). Pure: no React, no network.
 * The server prints (POST /print/repairs/:id and /print/repairs/:id/sticker); the phone only asks.
 */
import type { PrintStatus } from "../sales/receiptPrint";

export type RepairPrintKind = "receipt" | "sticker";

export interface RepairPrintState {
  status: PrintStatus;
  message: string | null;
}

export const IDLE_PRINT_STATE: RepairPrintState = { status: "idle", message: null };

const KIND_NAME: Record<RepairPrintKind, string> = {
  receipt: "الإيصال",
  sticker: "الاستيكر",
};

const autoPrinted = new Set<string>();

/**
 * True only the first time for this ticket and kind in this app session.
 * The automatic print after an intake must never repeat (remount, re-render, reopening the ticket).
 * A manual reprint never goes through this.
 */
export function claimRepairAutoPrint(ticketId: number, kind: RepairPrintKind): boolean {
  const key = `${kind}:${ticketId}`;
  if (autoPrinted.has(key)) return false;
  autoPrinted.add(key);
  return true;
}

/** Lets the next claim for this ticket and kind succeed again (the delivery receipt after the intake one). */
export function releaseRepairAutoPrint(ticketId: number, kind: RepairPrintKind): void {
  autoPrinted.delete(`${kind}:${ticketId}`);
}

/** Test helper only. */
export function resetRepairAutoPrint(): void {
  autoPrinted.clear();
}

export function repairPrintButtonLabel(kind: RepairPrintKind, status: PrintStatus): string {
  const name = KIND_NAME[kind];
  if (status === "printing") return "جارٍ الطباعة...";
  if (status === "sent") return `طباعة ${name} مرة أخرى`;
  if (status === "failed" || status === "unknown") return `إعادة طباعة ${name}`;
  return `طباعة ${name}`;
}

export interface RepairPrintLine {
  tone: "info" | "ok" | "warn" | "error";
  text: string;
}

/** One status line per print kind; null while nothing was printed yet. */
export function repairPrintStatusLine(kind: RepairPrintKind, state: RepairPrintState): RepairPrintLine | null {
  const name = KIND_NAME[kind];
  const detail = state.message ? ` ${state.message}` : "";
  switch (state.status) {
    case "printing":
      return { tone: "info", text: `جارٍ طباعة ${name}...` };
    case "sent":
      return { tone: "ok", text: `تم إرسال ${name} لطابور الطباعة` };
    case "unknown":
      return { tone: "warn", text: `لم نتأكد من طباعة ${name}.${detail}` };
    case "failed":
      return { tone: "error", text: `تعذرت طباعة ${name}.${detail}` };
    default:
      return null;
  }
}
