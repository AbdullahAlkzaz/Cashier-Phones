/** Pure helpers for sale-return form. The backend is the source of truth for totals/tax. */
import { cairoDate } from "@cashier/shared";

export interface ReturnableLine {
  id: number;
  phone_id: number | null;
  qty: number;
  returned_qty: number;
  returnable_qty: number;
  unit_price: number;
}

export interface ReturnPick {
  qty: number;
  /** When true, item is damaged and must NOT be restocked. */
  damaged: boolean;
}

export type ReturnPicks = Record<number, ReturnPick>;

export function clampReturnQty(value: number, line: Pick<ReturnableLine, "returnable_qty" | "phone_id">): number {
  if (!Number.isInteger(value) || value <= 0) return 0;
  const max = Math.max(0, line.returnable_qty);
  const capped = Math.min(value, max);
  // Phone is returned as a whole unit (0 or 1).
  if (line.phone_id !== null) return capped >= 1 ? 1 : 0;
  return capped;
}

export function lineReturnAmount(line: Pick<ReturnableLine, "unit_price">, qty: number): number {
  if (!Number.isInteger(qty) || qty <= 0) return 0;
  return qty * line.unit_price;
}

/** Preview only (before tax/credit rules). Server computes the real totals. */
export function returnPreviewTotal(lines: ReturnableLine[], picks: ReturnPicks): number {
  return lines.reduce((sum, line) => {
    const qty = clampReturnQty(picks[line.id]?.qty ?? 0, line);
    return sum + lineReturnAmount(line, qty);
  }, 0);
}

export function selectedReturnItems(
  lines: ReturnableLine[],
  picks: ReturnPicks,
): Array<{ sales_item_id: number; qty: number; restock: boolean }> {
  const items: Array<{ sales_item_id: number; qty: number; restock: boolean }> = [];
  for (const line of lines) {
    const qty = clampReturnQty(picks[line.id]?.qty ?? 0, line);
    if (qty <= 0) continue;
    const damaged = picks[line.id]?.damaged === true;
    items.push({ sales_item_id: line.id, qty, restock: !damaged });
  }
  return items;
}

export function hasSelectedReturn(lines: ReturnableLine[], picks: ReturnPicks): boolean {
  return selectedReturnItems(lines, picks).length > 0;
}

export function defaultReturnDate(): string {
  return cairoDate();
}
