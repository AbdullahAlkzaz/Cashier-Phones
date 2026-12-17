export type SupplierOption = { id: number; name: string };

export function normalizeSupplierOptions(raw: unknown): SupplierOption[] {
  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { items?: unknown }).items)
      ? ((raw as { items: unknown[] }).items)
      : [];
  const out: SupplierOption[] = [];
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const id = typeof r.id === "number" ? r.id : Number(r.id);
    const name = typeof r.name === "string" ? r.name.trim() : "";
    if (Number.isFinite(id) && id > 0 && name) out.push({ id, name });
  }
  return out;
}
