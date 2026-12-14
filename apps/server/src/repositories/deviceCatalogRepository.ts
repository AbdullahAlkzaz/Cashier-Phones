import type { Db } from "../db/index.js";

export interface DeviceCatalogSearchRow {
  model_id: number;
  brand: string;
  model: string;
  device_type: "phone" | "tablet" | "other";
  release_year: number | null;
}

export function searchDeviceModels(
  db: Db,
  input: { tokens: string[]; type?: "phone" | "tablet"; limit: number },
): DeviceCatalogSearchRow[] {
  const where: string[] = ["m.is_active = 1", "b.is_active = 1"];
  const params: unknown[] = [];

  if (input.type) {
    where.push("m.device_type = ?");
    params.push(input.type);
  }

  for (const token of input.tokens) {
    where.push("m.search_text LIKE '%' || ? || '%'");
    params.push(token);
  }

  const prefix = input.tokens[0] ?? "";
  const prefixParam = prefix ? `${prefix}%` : "";

  // q empty => prefixParam is '' so the first ORDER BY branch is neutral.
  const sql = `
    SELECT
      m.id AS model_id,
      b.name AS brand,
      m.name AS model,
      m.device_type AS device_type,
      m.release_year AS release_year
    FROM device_models m
    JOIN device_brands b ON b.id = m.brand_id
    WHERE ${where.join(" AND ")}
    ORDER BY
      CASE
        WHEN ? = '' THEN 1
        WHEN m.name_norm LIKE ? THEN 0
        WHEN b.name_norm LIKE ? THEN 0
        ELSE 1
      END ASC,
      CASE WHEN m.release_year IS NULL THEN 1 ELSE 0 END ASC,
      m.release_year DESC,
      m.name COLLATE NOCASE ASC,
      b.name COLLATE NOCASE ASC,
      m.id ASC
    LIMIT ?
  `;

  return db
    .prepare(sql)
    .all(...params, prefixParam, prefixParam, prefixParam, input.limit) as DeviceCatalogSearchRow[];
}
