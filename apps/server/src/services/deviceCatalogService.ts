import { normalizeSearchText } from "@cashier/shared";
import type { Db } from "../db/index.js";
import * as repo from "../repositories/deviceCatalogRepository.js";

export interface DeviceCatalogSearchInput {
  q?: string;
  type?: "phone" | "tablet";
  limit?: number;
}

export interface DeviceCatalogSearchItem {
  model_id: number;
  brand: string;
  model: string;
  device_type: "phone" | "tablet" | "other";
  release_year: number | null;
  label: string;
}

export function searchDeviceCatalog(
  db: Db,
  input: DeviceCatalogSearchInput,
): { items: DeviceCatalogSearchItem[] } {
  const q = typeof input.q === "string" ? input.q : "";
  const normalized = normalizeSearchText(q);
  const tokens = normalized ? normalized.split(" ").filter(Boolean) : [];
  const limit = Math.min(50, Math.max(1, Math.floor(input.limit ?? 20)));

  const rows = repo.searchDeviceModels(db, {
    tokens,
    type: input.type,
    limit,
  });

  return {
    items: rows.map((row) => ({
      model_id: row.model_id,
      brand: row.brand,
      model: row.model,
      device_type: row.device_type,
      release_year: row.release_year,
      label: `${row.brand} ${row.model}`.trim(),
    })),
  };
}
