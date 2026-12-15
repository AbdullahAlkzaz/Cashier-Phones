import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeSearchText } from "@cashier/shared";

export type CatalogDeviceType = "phone" | "tablet";

export interface CatalogModel {
  name: string;
  name_norm: string;
  device_type: CatalogDeviceType;
  release_year: number | null;
  aliases: string[];
  search_text: string;
}

export interface CatalogBrand {
  name: string;
  name_norm: string;
  aliases: string[];
  models: CatalogModel[];
}

export interface DeviceCatalog {
  version: 1;
  brands: CatalogBrand[];
}

interface CsvRow {
  brand: string;
  model: string;
  device_type: string;
  aliases_ar: string;
  release_year: string;
}

const EXPECTED_HEADER = [
  "brand",
  "model",
  "device_type",
  "aliases_ar",
  "release_year",
] as const;

// Small explicit map (script-owned). Keys are brand_norm.
// Brand alias = company name only (not product names like iPhone/iPad).
const BRAND_AR_ALIASES: Record<string, string[]> = {
  apple: ["ابل", "أبل"],
  samsung: ["سامسونج", "سامسونغ"],
  xiaomi: ["شاومي", "شياومي"],
};

export interface BuildReport {
  warnings: string[];
  files: string[];
  brandCount: number;
  modelCount: number;
}

export interface BuildResult {
  catalog: DeviceCatalog;
  report: BuildReport;
}

function fail(file: string, line: number, reason: string): never {
  throw new Error(`[catalog] ${path.basename(file)}:${line}: ${reason}`);
}

export function parseCsv(text: string, file: string): CsvRow[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && next === "\n") i++;
      // Skip a completely empty trailing line.
      if (row.length === 1 && row[0] === "" && field === "" && rows.length > 0) {
        row = [];
        field = "";
        continue;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  // Last field/row if file doesn't end with newline.
  if (inQuotes) fail(file, rows.length + 1, "علامة تنصيص غير مغلقة");
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  if (rows.length === 0) fail(file, 1, "ملف CSV فارغ");
  const header = rows[0]!.map((h) => h.trim());
  if (
    header.length !== EXPECTED_HEADER.length ||
    header.some((h, idx) => h !== EXPECTED_HEADER[idx])
  ) {
    fail(
      file,
      1,
      `الأعمدة غير صحيحة. المتوقع: ${EXPECTED_HEADER.join(",")} / الموجود: ${header.join(",")}`,
    );
  }

  const out: CsvRow[] = [];
  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i]!;
    // Ignore a single empty line at EOF (already mostly handled) but be strict otherwise.
    if (cols.length === 1 && cols[0]!.trim() === "") continue;
    if (cols.length !== EXPECTED_HEADER.length) {
      fail(
        file,
        i + 1,
        `عدد الأعمدة ${cols.length} وغير مطابق (${EXPECTED_HEADER.length})`,
      );
    }
    out.push({
      brand: cols[0] ?? "",
      model: cols[1] ?? "",
      device_type: cols[2] ?? "",
      aliases_ar: cols[3] ?? "",
      release_year: cols[4] ?? "",
    });
  }
  return out;
}

function dedupeAliases(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const value = raw.trim();
    if (!value) continue;
    const norm = normalizeSearchText(value);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(value);
  }
  return out;
}

function buildSearchText(parts: string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const norm = normalizeSearchText(part);
    if (!norm) continue;
    // keep token-level uniqueness for cleanliness; whole string is used for includes.
    for (const token of norm.split(" ").filter(Boolean)) {
      if (seen.has(token)) continue;
      seen.add(token);
      out.push(token);
    }
  }
  return out.join(" ");
}

export function buildDeviceCatalogFromCsvFiles(
  files: string[],
  opts?: { currentYear?: number },
): BuildResult {
  const currentYear = opts?.currentYear ?? new Date().getFullYear();
  const maxYear = currentYear + 1;
  const warnings: string[] = [];

  const brandByNorm = new Map<
    string,
    { name: string; aliases: string[]; models: Map<string, CatalogModel> }
  >();
  const modelSeen = new Map<string, string>(); // key -> "file:line"

  const sortedFiles = [...files].sort((a, b) =>
    path.basename(a).localeCompare(path.basename(b)),
  );

  for (const file of sortedFiles) {
    const raw = fs.readFileSync(file);
    const text = raw.toString("utf8").replace(/^\uFEFF/, "");
    const rows = parseCsv(text, file);

    rows.forEach((row, index) => {
      const line = index + 2; // header is line 1
      const brand = row.brand.trim();
      const model = row.model.trim();
      const deviceType = row.device_type.trim().toLowerCase();
      const aliasesRaw = row.aliases_ar;
      const yearRaw = row.release_year.trim();

      if (!brand) fail(file, line, "العمود brand فارغ");
      if (!model) fail(file, line, "العمود model فارغ");
      if (deviceType !== "phone" && deviceType !== "tablet") {
        fail(
          file,
          line,
          `device_type غير صحيح (${row.device_type}). المسموح: phone أو tablet`,
        );
      }

      let releaseYear: number | null = null;
      if (yearRaw) {
        if (!/^\d{4}$/.test(yearRaw)) {
          fail(file, line, `release_year غير صحيح (${row.release_year})`);
        }
        releaseYear = Number(yearRaw);
        if (releaseYear < 2000 || releaseYear > maxYear) {
          fail(
            file,
            line,
            `release_year خارج النطاق 2000-${maxYear} (${releaseYear})`,
          );
        }
      }

      const brandNorm = normalizeSearchText(brand);
      if (!brandNorm) fail(file, line, "brand غير صالح بعد normalize");

      const modelNorm = normalizeSearchText(model);
      if (!modelNorm) fail(file, line, "model غير صالح بعد normalize");

      const key = `${brandNorm}\0${modelNorm}`;
      const prev = modelSeen.get(key);
      if (prev) {
        fail(
          file,
          line,
          `موديل مكرر (${brand} / ${model}) موجود أيضًا في ${prev}`,
        );
      }
      modelSeen.set(key, `${path.basename(file)}:${line}`);

      let brandEntry = brandByNorm.get(brandNorm);
      if (!brandEntry) {
        const brandAliases = BRAND_AR_ALIASES[brandNorm];
        if (!brandAliases) {
          fail(
            file,
            line,
            `لا يوجد اسم عربي للماركة "${brand}" في خريطة الماركات داخل السكربت. أضفها ثم أعد البناء.`,
          );
        }
        brandEntry = { name: brand, aliases: [...brandAliases], models: new Map() };
        brandByNorm.set(brandNorm, brandEntry);
      } else if (brandEntry.name !== brand) {
        warnings.push(
          `اختلاف كتابة الماركة: تم استخدام "${brandEntry.name}" وتجاهل "${brand}" (${path.basename(file)}:${line})`,
        );
      }

      const aliases = dedupeAliases(
        aliasesRaw
          .split("|")
          .map((s) => s.trim())
          .filter(Boolean),
      );

      // Dedupe brand aliases too (map may contain variants) after normalize.
      brandEntry.aliases = dedupeAliases(brandEntry.aliases);

      const searchText = buildSearchText([
        brandEntry.name,
        ...brandEntry.aliases,
        model,
        ...aliases,
      ]);

      brandEntry.models.set(modelNorm, {
        name: model,
        name_norm: modelNorm,
        device_type: deviceType as CatalogDeviceType,
        release_year: releaseYear,
        aliases,
        search_text: searchText,
      });
    });
  }

  const brands: CatalogBrand[] = [...brandByNorm.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]) || a[1].name.localeCompare(b[1].name))
    .map(([, b]) => ({
      name: b.name,
      name_norm: normalizeSearchText(b.name),
      aliases: dedupeAliases(b.aliases),
      models: [...b.models.values()].sort((a, b) => {
        if (a.device_type !== b.device_type) return a.device_type.localeCompare(b.device_type);
        const ay = a.release_year ?? 9999;
        const by = b.release_year ?? 9999;
        if (ay !== by) return ay - by;
        if (a.name_norm !== b.name_norm) return a.name_norm.localeCompare(b.name_norm);
        return a.name.localeCompare(b.name);
      }),
    }));

  const modelCount = brands.reduce((n, b) => n + b.models.length, 0);
  return {
    catalog: { version: 1, brands },
    report: {
      warnings,
      files: sortedFiles.map((f) => path.basename(f)),
      brandCount: brands.length,
      modelCount,
    },
  };
}

export function defaultSeedDir(): string {
  // apps/server/src/catalog -> repo root/docs/seed
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../docs/seed");
}

export function defaultOutputPath(): string {
  // apps/server/src/catalog -> apps/server/src/data/deviceCatalog.json
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data/deviceCatalog.json");
}

export function listSeedCsvFiles(seedDir = defaultSeedDir()): string[] {
  if (!fs.existsSync(seedDir)) {
    throw new Error(`[catalog] مجلد seed غير موجود: ${seedDir}`);
  }
  const files = fs
    .readdirSync(seedDir)
    .filter((name) => /^catalog_part.*\.csv$/i.test(name))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => path.join(seedDir, name));
  if (files.length === 0) {
    throw new Error(`[catalog] لا توجد ملفات catalog_part*.csv في ${seedDir}`);
  }
  return files;
}

export function buildDeviceCatalog(seedDir = defaultSeedDir()): BuildResult {
  return buildDeviceCatalogFromCsvFiles(listSeedCsvFiles(seedDir));
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(value, null, 2) + "\n";
}

export function writeCatalogJson(
  catalog: DeviceCatalog,
  outputPath = defaultOutputPath(),
): void {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, stableStringify(catalog), "utf8");
}

function main(): void {
  try {
    const result = buildDeviceCatalog();
    writeCatalogJson(result.catalog);
    for (const warning of result.report.warnings) {
      console.warn(`[catalog] تحذير: ${warning}`);
    }
    console.log(
      `[catalog] OK: ${result.report.brandCount} brands, ${result.report.modelCount} models -> ${path.relative(process.cwd(), defaultOutputPath())}`,
    );
    console.log(`[catalog] files: ${result.report.files.join(", ")}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(message);
    process.exit(1);
  }
}

const isDirectRun = (() => {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    return path.resolve(argv1) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  main();
}
