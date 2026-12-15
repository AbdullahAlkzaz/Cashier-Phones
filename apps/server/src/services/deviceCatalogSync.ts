import { createHash } from "node:crypto";
import type { Db } from "../db/index.js";
import { getSetting, setSetting } from "./settingsService.js";
import catalogJson from "../data/deviceCatalog.json";
import type { DeviceCatalog } from "../catalog/buildDeviceCatalog.js";

export const DEVICE_CATALOG_HASH_KEY = "device_catalog_hash";
const CATALOG_SYNC_VERSION = "2"; // bump when sync semantics change and existing DBs must re-apply

export interface DeviceCatalogSyncResult {
  status: "skipped" | "applied" | "failed";
  hash: string;
  brandsInserted: number;
  modelsInserted: number;
  modelsUpdated: number;
  reason?: string;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function catalogContentHash(catalog: DeviceCatalog): string {
  return sha256(`${CATALOG_SYNC_VERSION}:${JSON.stringify(catalog)}`);
}

function asCatalog(value: unknown): DeviceCatalog {
  if (!value || typeof value !== "object") throw new Error("catalog JSON غير صالح");
  const v = value as Record<string, unknown>;
  if (v.version !== 1 || !Array.isArray(v.brands)) {
    throw new Error("catalog JSON غير صالح (version/brands)");
  }
  for (const brand of v.brands) {
    if (!brand || typeof brand !== "object") throw new Error("catalog brand غير صالح");
    const b = brand as Record<string, unknown>;
    if (typeof b.name !== "string" || typeof b.name_norm !== "string" || !Array.isArray(b.models)) {
      throw new Error("catalog brand غير صالح");
    }
    for (const model of b.models as unknown[]) {
      if (!model || typeof model !== "object") throw new Error("catalog model غير صالح");
      const m = model as Record<string, unknown>;
      if (
        typeof m.name !== "string" ||
        typeof m.name_norm !== "string" ||
        (m.device_type !== "phone" && m.device_type !== "tablet") ||
        typeof m.search_text !== "string"
      ) {
        throw new Error("catalog model غير صالح");
      }
    }
  }
  return v as unknown as DeviceCatalog;
}

function jsonArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((x): x is string => typeof x === "string");
}

function mergeAliases(existingRaw: string | null, incoming: string[]): string {
  const merged = [...jsonArray(existingRaw ? safeParseJson(existingRaw) : []), ...incoming];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of merged) {
    const s = String(item).trim();
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return JSON.stringify(out);
}

function safeParseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return [];
  }
}

export function bundledDeviceCatalog(): DeviceCatalog {
  return asCatalog(catalogJson);
}

export function deviceCatalogHash(catalog: DeviceCatalog = bundledDeviceCatalog()): string {
  return catalogContentHash(catalog);
}

export function syncDeviceCatalog(
  db: Db,
  catalogInput: unknown,
  options?: { hash?: string },
): DeviceCatalogSyncResult {
  const catalog = asCatalog(catalogInput);
  const hash = options?.hash ?? catalogContentHash(catalog);
  const current = getSetting(db, DEVICE_CATALOG_HASH_KEY);
  if (current === hash) {
    return { status: "skipped", hash, brandsInserted: 0, modelsInserted: 0, modelsUpdated: 0 };
  }

  let brandsInserted = 0;
  let modelsInserted = 0;
  let modelsUpdated = 0;

  const tx = db.transaction(() => {
    const selectBrand = db.prepare(
      "SELECT id, name, aliases, source, is_active FROM device_brands WHERE name_norm = ?",
    );
    const insertBrand = db.prepare(
      "INSERT INTO device_brands(name, name_norm, aliases, source, is_active) VALUES (?, ?, ?, 'seed', 1)",
    );
    const updateBrand = db.prepare(
      "UPDATE device_brands SET aliases = ? WHERE id = ?",
    );

    const selectModel = db.prepare(
      `SELECT id, name, aliases, release_year, search_text, source, is_active
       FROM device_models WHERE brand_id = ? AND name_norm = ?`,
    );
    const insertModel = db.prepare(
      `INSERT INTO device_models(
         brand_id, name, name_norm, device_type, release_year, aliases, search_text, source, is_active
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'seed', 1)`,
    );
    const updateModel = db.prepare(
      `UPDATE device_models
       SET aliases = ?, release_year = ?, search_text = ?
       WHERE id = ?`,
    );

    for (const brand of catalog.brands) {
      const existingBrand = selectBrand.get(brand.name_norm) as
        | { id: number; name: string; aliases: string; source: string; is_active: number }
        | undefined;

      let brandId: number;
      if (!existingBrand) {
        const info = insertBrand.run(
          brand.name,
          brand.name_norm,
          JSON.stringify(brand.aliases ?? []),
        );
        brandId = Number(info.lastInsertRowid);
        brandsInserted++;
      } else {
        brandId = existingBrand.id;
        // Seed brand aliases must match bundled JSON exactly (fixes stale aliases in old DBs).
        // Owner rows are never touched.
        if (existingBrand.source === "seed") {
          const nextAliases = JSON.stringify(brand.aliases ?? []);
          if (nextAliases !== (existingBrand.aliases ?? "[]")) {
            updateBrand.run(nextAliases, brandId);
          }
        }
        // Never change is_active. Never change name.
      }

      for (const model of brand.models) {
        const existingModel = selectModel.get(brandId, model.name_norm) as
          | {
              id: number;
              name: string;
              aliases: string;
              release_year: number | null;
              search_text: string;
              source: string;
              is_active: number;
            }
          | undefined;

        if (!existingModel) {
          insertModel.run(
            brandId,
            model.name,
            model.name_norm,
            model.device_type,
            model.release_year ?? null,
            JSON.stringify(model.aliases ?? []),
            model.search_text ?? "",
          );
          modelsInserted++;
          continue;
        }

        // Existing row: keep is_active as-is. Do not delete/hide/re-activate.
        // Owner rows are never touched.
        if (existingModel.source === "owner") continue;

        // Seed rows: rebuild search_text to canonical JSON (fixes stale brand-alias tokens),
        // merge aliases, and fill missing release_year.
        const mergedAliases = mergeAliases(existingModel.aliases, model.aliases ?? []);
        const nextReleaseYear =
          existingModel.release_year == null && model.release_year != null
            ? model.release_year
            : existingModel.release_year;
        const nextSearchText = model.search_text ?? existingModel.search_text ?? "";

        if (
          mergedAliases !== (existingModel.aliases ?? "[]") ||
          nextReleaseYear !== existingModel.release_year ||
          nextSearchText !== (existingModel.search_text ?? "")
        ) {
          // Never touch name or is_active.
          updateModel.run(mergedAliases, nextReleaseYear ?? null, nextSearchText, existingModel.id);
          modelsUpdated++;
        }
      }
    }

    setSetting(db, DEVICE_CATALOG_HASH_KEY, hash);
  });

  tx();
  return { status: "applied", hash, brandsInserted, modelsInserted, modelsUpdated };
}

export function syncBundledDeviceCatalog(db: Db): DeviceCatalogSyncResult {
  try {
    return syncDeviceCatalog(db, catalogJson);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[catalog] فشل مزامنة كتالوج الأجهزة:", message);
    return {
      status: "failed",
      hash: "",
      brandsInserted: 0,
      modelsInserted: 0,
      modelsUpdated: 0,
      reason: message,
    };
  }
}
