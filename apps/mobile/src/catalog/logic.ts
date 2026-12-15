/** Pure helpers for device-catalog search/selection (shared by repair/phone/purchase forms). */

export function toLatinDigits(value: string): string {
  return value.replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
}

export const CATALOG_QUERY_MIN = 2;
export const CATALOG_LIMIT = 8;
export const CATALOG_DEBOUNCE_MS = 300;
export const CATALOG_QUERY_MAX = 120;

export type CatalogSuggestion = { model_id: number; label: string; brand?: string; model?: string };

export function normalizeCatalogQuery(raw: string): string {
  return toLatinDigits(raw).trim().slice(0, CATALOG_QUERY_MAX);
}

export function canSearchCatalog(query: string): boolean {
  return normalizeCatalogQuery(query).length >= CATALOG_QUERY_MIN;
}

export function buildCatalogSearchPath(query: string, limit = CATALOG_LIMIT): string | null {
  const q = normalizeCatalogQuery(query);
  if (q.length < CATALOG_QUERY_MIN) return null;
  const safeLimit = Math.max(1, Math.min(20, Math.floor(limit)));
  return `/device-catalog/search?q=${encodeURIComponent(q)}&limit=${safeLimit}`;
}

export function mapCatalogSuggestions(payload: unknown, max = CATALOG_LIMIT): CatalogSuggestion[] {
  if (!payload || typeof payload !== "object") return [];
  const items = (payload as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  const out: CatalogSuggestion[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const model_id = typeof r.model_id === "number" && Number.isInteger(r.model_id) && r.model_id > 0 ? r.model_id : null;
    const label = typeof r.label === "string" ? r.label.trim() : "";
    if (!model_id || !label) continue;
    const brand = typeof r.brand === "string" ? r.brand.trim() : "";
    const model = typeof r.model === "string" ? r.model.trim() : "";
    out.push({ model_id, label, ...(brand ? { brand } : {}), ...(model ? { model } : {}) });
    if (out.length >= max) break;
  }
  return out;
}

export function shouldApplyCatalogResponse(
  requestId: number,
  activeRequestId: number,
  query: string,
  activeQuery: string,
): boolean {
  return requestId === activeRequestId && normalizeCatalogQuery(query) === normalizeCatalogQuery(activeQuery);
}

export type CatalogPickState = {
  value: string;
  catalog_model_id: number | null;
  selectedLabel: string | null;
};

export function applyCatalogPick(item: CatalogSuggestion): CatalogPickState {
  return { value: item.label, catalog_model_id: item.model_id, selectedLabel: item.label };
}

export function applyCatalogTextInput(
  text: string,
  prev: CatalogPickState,
): CatalogPickState {
  const next = toLatinDigits(text);
  const keep = prev.selectedLabel != null && next === prev.selectedLabel;
  return {
    value: next,
    catalog_model_id: keep ? prev.catalog_model_id : null,
    selectedLabel: keep ? prev.selectedLabel : null,
  };
}

/** Repair edit body must not touch catalog_model_id unless the device field changed. */
export type RepairEditDevicePatch =
  | { kind: "unchanged" }
  | { kind: "picked"; catalog_model_id: number }
  | { kind: "manual"; catalog_model_id: null };

export function repairEditDevicePatch(input: {
  originalDeviceModel: string;
  currentDeviceModel: string;
  catalogModelId: number | null;
  selectedLabel: string | null;
}): RepairEditDevicePatch {
  const original = input.originalDeviceModel.trim();
  const current = input.currentDeviceModel.trim();
  if (current === original && input.catalogModelId == null && input.selectedLabel == null) {
    return { kind: "unchanged" };
  }
  if (input.catalogModelId != null) return { kind: "picked", catalog_model_id: input.catalogModelId };
  // User changed text manually (or changed then cleared selection) => clear old link.
  if (current !== original) return { kind: "manual", catalog_model_id: null };
  // Same text but somehow state exists; treat as unchanged.
  return { kind: "unchanged" };
}

export function buildRepairEditBody<T extends Record<string, unknown>>(
  base: T,
  patch: RepairEditDevicePatch,
): T | (T & { catalog_model_id: number | null }) {
  if (patch.kind === "unchanged") return base;
  return { ...base, catalog_model_id: patch.catalog_model_id };
}

export function suggestionBrandModel(item: CatalogSuggestion): { brand: string; model: string } {
  const brand = (item.brand ?? "").trim();
  const model = (item.model ?? "").trim();
  if (brand && model) return { brand, model };
  // Fallback: split label "Brand Model..." conservatively.
  const label = item.label.trim();
  if (!brand && !model && label) {
    const parts = label.split(/\s+/);
    if (parts.length >= 2) return { brand: parts[0] ?? label, model: parts.slice(1).join(" ") };
    return { brand: "", model: label };
  }
  return { brand, model: model || label };
}
