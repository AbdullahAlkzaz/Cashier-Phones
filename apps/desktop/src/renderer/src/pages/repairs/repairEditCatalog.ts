export type RepairEditCatalogPatch =
  | { kind: "unchanged" }
  | { kind: "picked"; catalog_model_id: number }
  | { kind: "manual"; catalog_model_id: null };

export function repairEditCatalogPatch(input: {
  originalDeviceModel: string;
  currentDeviceModel: string;
  catalogModelId: number | null;
}): RepairEditCatalogPatch {
  const original = input.originalDeviceModel.trim();
  const current = input.currentDeviceModel.trim();
  if (current === original && input.catalogModelId == null) {
    return { kind: "unchanged" };
  }
  if (input.catalogModelId != null) {
    return { kind: "picked", catalog_model_id: input.catalogModelId };
  }
  if (current !== original) {
    return { kind: "manual", catalog_model_id: null };
  }
  return { kind: "unchanged" };
}

export function buildRepairEditBody<T extends Record<string, unknown>>(
  base: T,
  patch: RepairEditCatalogPatch,
): T & { catalog_model_id?: number | null } {
  if (patch.kind === "unchanged") return { ...base };
  return { ...base, catalog_model_id: patch.catalog_model_id };
}
