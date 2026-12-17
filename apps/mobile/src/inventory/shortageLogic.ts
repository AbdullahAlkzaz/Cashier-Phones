export type ShortageStatusFilter = "all" | "out" | "low";

export interface ShortageRowLike {
  product_id: number;
  name: string;
  suggested_qty: number;
  last_supplier_id: number | null;
  last_supplier_name: string | null;
  saved_supplier_id?: number | null;
  saved_supplier_name?: string | null;
}

export interface SelectedShortage {
  product_id: number;
  name: string;
  last_supplier_id: number | null;
  last_supplier_name: string | null;
  qty_requested: number;
}

export interface ShortageSelectionState {
  /** Selected items keyed by product_id; persists across filter/page changes. */
  selected: Record<number, SelectedShortage>;
}

export interface ShortageGroup {
  key: string;
  supplierName: string | null;
  label: string;
  items: Array<{
    product_id: number;
    name: string;
    qty_requested: number;
  }>;
}

export function clampQty(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(1, Math.floor(value));
}

export function emptyShortageSelection(): ShortageSelectionState {
  return { selected: {} };
}

export function isShortageSelected(state: ShortageSelectionState, productId: number): boolean {
  return state.selected[productId] !== undefined;
}

export function selectedShortageCount(state: ShortageSelectionState): number {
  return Object.keys(state.selected).length;
}

export function selectedQtyFor(
  state: ShortageSelectionState,
  row: ShortageRowLike,
): number {
  return state.selected[row.product_id]?.qty_requested ?? clampQty(row.suggested_qty);
}

export function toggleShortageRow(
  state: ShortageSelectionState,
  row: ShortageRowLike,
  selected: boolean,
): ShortageSelectionState {
  const next = { ...state.selected };
  if (selected) {
    const supplierId = row.saved_supplier_id ?? row.last_supplier_id ?? null;
    const supplierName = (row.saved_supplier_name ?? row.last_supplier_name) ?? null;
    next[row.product_id] = {
      product_id: row.product_id,
      name: row.name,
      last_supplier_id: supplierId,
      last_supplier_name: supplierName,
      qty_requested: next[row.product_id]?.qty_requested ?? clampQty(row.suggested_qty),
    };
  } else {
    delete next[row.product_id];
  }
  return { selected: next };
}

export function toggleShortagePage(
  state: ShortageSelectionState,
  rows: ShortageRowLike[],
  selected: boolean,
): ShortageSelectionState {
  let next = state;
  for (const row of rows) next = toggleShortageRow(next, row, selected);
  return next;
}

export function setShortageQty(
  state: ShortageSelectionState,
  row: ShortageRowLike,
  qty: number,
): ShortageSelectionState {
  const existing = state.selected[row.product_id];
  if (!existing) return state;
  return {
    selected: {
      ...state.selected,
      [row.product_id]: { ...existing, qty_requested: clampQty(qty) },
    },
  };
}

export function clearShortageSelection(): ShortageSelectionState {
  return emptyShortageSelection();
}

export function selectedShortages(state: ShortageSelectionState): SelectedShortage[] {
  return Object.values(state.selected).sort((a, b) => a.name.localeCompare(b.name, "ar") || a.product_id - b.product_id);
}

export function groupSelectedBySupplier(state: ShortageSelectionState): ShortageGroup[] {
  const map = new Map<string, ShortageGroup>();
  for (const row of selectedShortages(state)) {
    const key = row.last_supplier_id == null ? "__none__" : String(row.last_supplier_id);
    const label = row.last_supplier_name?.trim() || "بدون مورد";
    const group = map.get(key) ?? {
      key,
      supplierName: row.last_supplier_id == null ? null : label,
      label,
      items: [],
    };
    group.items.push({ product_id: row.product_id, name: row.name, qty_requested: clampQty(row.qty_requested) });
    map.set(key, group);
  }
  return [...map.values()].sort((a, b) => {
    if (a.supplierName === null && b.supplierName === null) return 0;
    if (a.supplierName === null) return 1;
    if (b.supplierName === null) return -1;
    return a.supplierName.localeCompare(b.supplierName, "ar");
  });
}

export function buildWhatsAppShortageText(input: {
  shopName?: string | null;
  selection: ShortageSelectionState;
  maxChars?: number;
}): string {
  const maxChars = input.maxChars ?? 3500;
  const groups = groupSelectedBySupplier(input.selection);
  const lines: string[] = [];
  const title = input.shopName?.trim() ? `نواقص ${input.shopName.trim()}` : "نواقص المحل";
  lines.push(title);
  lines.push("");
  if (groups.length === 0) {
    lines.push("لا توجد أصناف محددة.");
  } else {
    for (const group of groups) {
      lines.push(`المورد: ${group.label}`);
      for (const item of group.items) {
        lines.push(`- ${item.name} × ${item.qty_requested}`);
      }
      lines.push("");
    }
  }
  let text = lines.join("\n").trim();
  if (text.length <= maxChars) return text;
  const suffix = "\n\n... تم اختصار القائمة";
  return text.slice(0, Math.max(0, maxChars - suffix.length)).trimEnd() + suffix;
}

export function shortageSummaryCounts(input: {
  out_count?: number;
  low_count?: number;
} | null | undefined): { out: number; low: number; total: number } {
  const out = Math.max(0, Number(input?.out_count ?? 0));
  const low = Math.max(0, Number(input?.low_count ?? 0));
  return { out, low, total: out + low };
}

export function shortageExportItems(state: ShortageSelectionState): Array<{ product_id: number; qty_requested: number; supplier_id?: number }> {
  return selectedShortages(state).map((row) => ({
    product_id: row.product_id,
    qty_requested: clampQty(row.qty_requested),
    ...(row.last_supplier_id != null ? { supplier_id: row.last_supplier_id } : {}),
  }));
}

export interface ShortageUpsertInput {
  product_id: number;
  qty_needed: number;
  supplier_id?: number | null;
  note?: string;
}

export function buildShortageUpsertBody(input: {
  productId: number;
  qtyNeeded: number;
  supplierId: number | null;
  note: string;
}): ShortageUpsertInput {
  const body: ShortageUpsertInput = {
    product_id: input.productId,
    qty_needed: clampQty(input.qtyNeeded),
  };
  if (input.supplierId != null) body.supplier_id = input.supplierId;
  else body.supplier_id = null;
  const note = input.note.trim();
  if (note) body.note = note;
  else body.note = "";
  return body;
}

export function nextShortageStatus(status: "open" | "ordered"): "open" | "ordered" {
  return status === "open" ? "ordered" : "open";
}

export function shortageStatusActionLabel(status: "open" | "ordered"): string {
  return status === "open" ? "تم الطلب" : "إعادة فتح";
}
