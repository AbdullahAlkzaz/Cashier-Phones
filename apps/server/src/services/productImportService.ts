import { createHash, randomBytes } from "node:crypto";
import ExcelJS from "exceljs";
import {
  egpToPiasters,
  IMPORT_INSTRUCTIONS,
  PRODUCT_IMPORT_HEADERS,
  toAsciiDigits,
  type ImportIssue,
  type ImportOptions,
  type ImportPreview,
  type ImportRowPreview,
} from "@cashier/shared";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import { audit } from "./auditService.js";
import { insertStockLot, lastInsertRowid } from "./fifoService.js";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const PREVIEW_TTL_MS = 15 * 60 * 1000;
const EXAMPLE_NAME = "شاحن مثال";
const EXAMPLE_NOTE = "صف مثال يمكن حذفه";

type ColumnKey =
  | "name"
  | "category"
  | "barcode"
  | "sku"
  | "cost"
  | "sale"
  | "min_sale"
  | "qty"
  | "min_qty"
  | "notes";

type RawRow = { line: number; values: Partial<Record<ColumnKey, string>> };
type Actor = {
  userId?: number | null;
  deviceId?: number | null;
  deviceName?: string;
};
type CacheEntry = {
  fileName: string;
  hash: string;
  options: ImportOptions;
  preview: ImportPreview;
  rows: RawRow[];
  dataSignature: string;
  createdAt: number;
};

const previews = new Map<string, CacheEntry>();

const HEADER_ALIASES: Record<string, ColumnKey> = {
  الاسم: "name",
  التصنيف: "category",
  الباركود: "barcode",
  الكود: "sku",
  التكلفة: "cost",
  "سعر البيع": "sale",
  "الحد الأدنى لسعر البيع": "min_sale",
  "الكمية الافتتاحية": "qty",
  "حد التنبيه": "min_qty",
  الملاحظات: "notes",
};

const REQUIRED_HEADERS: ColumnKey[] = ["name", "category", "cost", "sale", "qty"];

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    const cell = value as {
      richText?: Array<{ text?: string }>;
      text?: string;
      result?: unknown;
      error?: string;
    };
    if (cell.richText) return cell.richText.map((part) => part.text ?? "").join("");
    if (cell.text !== undefined) return cellText(cell.text);
    if (cell.result !== undefined) return cellText(cell.result);
    if (cell.error) return "";
  }
  return toAsciiDigits(String(value).replace(/^\uFEFF/, "").trim());
}

function normalizeHeader(value: string): string {
  return cellText(value).replace(/\*/g, "").replace(/\s+/g, " ").trim();
}

function headerKey(value: string): ColumnKey | undefined {
  const normalized = normalizeHeader(value);
  if (HEADER_ALIASES[normalized]) return HEADER_ALIASES[normalized];
  return Object.entries(HEADER_ALIASES).find(([alias]) =>
    normalized.startsWith(`${alias} (`),
  )?.[1] as ColumnKey | undefined;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const input = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

async function sheetRows(buffer: Buffer, fileName: string): Promise<string[][]> {
  if (/\.csv$/i.test(fileName) || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    return parseCsv(buffer.toString("utf8"));
  }
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  const sheet = workbook.getWorksheet("المنتجات") ?? workbook.worksheets[0];
  if (!sheet) throw Errors.importTemplateInvalid("الملف لا يحتوي على ورقة منتجات");
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values = Array.from({ length: PRODUCT_IMPORT_HEADERS.length }, (_, index) =>
      cellText(row.getCell(index + 1).value),
    );
    if (values.some((value) => value !== "")) rows.push(values);
  });
  return rows;
}

function parseRows(rows: string[][]): { rows: RawRow[]; skipped: number } {
  const header = rows[0] ?? [];
  const columns: Partial<Record<ColumnKey, number>> = {};
  header.forEach((cell, index) => {
    const key = headerKey(cell);
    if (key && columns[key] === undefined) columns[key] = index;
  });
  const missing = REQUIRED_HEADERS.filter((key) => columns[key] === undefined);
  if (missing.length)
    throw Errors.importTemplateInvalid(
      `الأعمدة الإجبارية ناقصة: ${missing.join("، ")}`,
    );

  const parsed: RawRow[] = [];
  let skipped = 0;
  for (let i = 1; i < rows.length; i += 1) {
    const cells = rows[i]!;
    const values: RawRow["values"] = {};
    for (const [key, index] of Object.entries(columns)) {
      values[key as ColumnKey] = cellText(cells[index as number]);
    }
    if (
      (values.name === EXAMPLE_NAME && values.notes === EXAMPLE_NOTE) ||
      Object.values(values).every((value) => !value)
    ) {
      skipped += 1;
      continue;
    }
    parsed.push({ line: i + 1, values });
  }
  return { rows: parsed, skipped };
}

function parseInteger(value: string): number | null {
  const digits = toAsciiDigits(value.replace(/\s+/g, "")).replace(/,/g, "");
  if (!/^\d+$/.test(digits)) return null;
  const number = Number(digits);
  return Number.isSafeInteger(number) ? number : null;
}

function dataSignature(db: Db): string {
  const hash = createHash("sha256");
  const products = db
    .prepare(
      `SELECT id, name, sku, barcode, cost_price, sale_price, qty, min_qty, is_active
       FROM products ORDER BY id`,
    )
    .iterate() as Iterable<Record<string, unknown>>;
  for (const row of products) hash.update(JSON.stringify(row)).update("\n");
  const categories = db
    .prepare("SELECT id, name, is_active FROM categories ORDER BY id")
    .iterate() as Iterable<Record<string, unknown>>;
  for (const row of categories) hash.update(JSON.stringify(row)).update("\n");
  const { n } = db
    .prepare("SELECT COUNT(*) AS n FROM import_batches")
    .get() as { n: number };
  hash.update(String(n));
  return hash.digest("hex");
}

function duplicateBatch(db: Db, hash: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM import_batches WHERE file_hash = ? LIMIT 1").get(hash),
  );
}

function validate(
  db: Db,
  rows: RawRow[],
  skipped: number,
  options: ImportOptions,
  hash: string,
  fileName: string,
): ImportPreview {
  const issues: ImportIssue[] = [];
  const previews: ImportRowPreview[] = [];
  const categoryIds = new Map<string, number>();
  for (const row of db
    .prepare("SELECT id, name FROM categories")
    .all() as Array<{ id: number; name: string }>) {
    categoryIds.set(row.name, row.id);
  }
  const existingByBarcode = new Map<string, number>();
  const existingBySku = new Map<string, number>();
  for (const row of db
    .prepare("SELECT id, sku, barcode FROM products")
    .all() as Array<{ id: number; sku: string | null; barcode: string | null }>) {
    if (row.barcode) existingByBarcode.set(row.barcode, row.id);
    if (row.sku) existingBySku.set(row.sku, row.id);
  }

  const seenBarcodes = new Map<string, number>();
  const seenSkus = new Map<string, number>();
  const counts = { new: 0, updated: 0, skipped, errors: 0, warnings: 0 };
  let openingValue = 0;

  for (const raw of rows) {
    const { line, values } = raw;
    const name = values.name ?? "";
    const category = values.category ?? "";
    const barcode = values.barcode ?? "";
    const sku = values.sku ?? "";
    const cost = values.cost ? egpToPiasters(values.cost) : null;
    const sale = values.sale ? egpToPiasters(values.sale) : null;
    const minSale =
      values.min_sale === undefined || values.min_sale === ""
        ? null
        : egpToPiasters(values.min_sale);
    const qty = values.qty ? parseInteger(values.qty) : null;
    const minQty =
      values.min_qty === undefined || values.min_qty === ""
        ? undefined
        : parseInteger(values.min_qty);
    const rowIssues: ImportIssue[] = [];
    const capture = (
      field: string,
      message_ar: string,
      severity: ImportIssue["severity"],
    ) => {
      const issue: ImportIssue = { row: line, field, message_ar, severity };
      rowIssues.push(issue);
      issues.push(issue);
    };

    if (!name) capture("الاسم*", "الاسم مطلوب", "error");
    if (!category) capture("التصنيف*", "التصنيف مطلوب", "error");
    if (cost === null || cost < 0)
      capture("التكلفة*", "التكلفة رقم غير صالح أو سالب", "error");
    if (sale === null || sale < 0)
      capture("سعر البيع*", "سعر البيع رقم غير صالح أو سالب", "error");
    if (qty === null || qty < 0)
      capture("الكمية الافتتاحية*", "الكمية رقم غير صالح أو سالب", "error");
    if (minQty === null)
      capture("حد التنبيه", "حد التنبيه رقم غير صالح أو سالب", "error");
    if (minSale === null && values.min_sale)
      capture("الحد الأدنى لسعر البيع", "الحد الأدنى رقم غير صالح أو سالب", "error");
    if (minSale !== null && sale !== null && minSale > sale)
      capture("الحد الأدنى لسعر البيع", "الحد الأدنى أكبر من سعر البيع", "error");

    if (barcode) {
      const previous = seenBarcodes.get(barcode);
      if (previous !== undefined)
        capture("الباركود", `مكرر داخل الملف في السطر ${previous}`, "error");
      else seenBarcodes.set(barcode, line);
    }
    if (sku) {
      const previous = seenSkus.get(sku);
      if (previous !== undefined)
        capture("الكود", `مكرر داخل الملف في السطر ${previous}`, "error");
      else seenSkus.set(sku, line);
    }

    let matchedId: number | null = null;
    let matchedField = "الباركود";
    if (barcode && existingByBarcode.has(barcode)) {
      matchedId = existingByBarcode.get(barcode)!;
    } else if (sku && existingBySku.has(sku)) {
      matchedId = existingBySku.get(sku)!;
      matchedField = "الكود";
    }
    if (matchedId !== null && options.mode === "create_only")
      capture(
        matchedField,
        "المنتج موجود بالفعل؛ وضع الإضافة الجديدة فقط لا يعدّله",
        "error",
      );
    if (!categoryIds.has(category) && !options.create_categories)
      capture("التصنيف*", "التصنيف غير موجود وخيار إنشائه غير مفعّل", "error");

    if (sale !== null && cost !== null && sale < cost)
      capture("سعر البيع*", "سعر البيع أقل من التكلفة", "warning");
    if (qty === 0)
      capture("الكمية الافتتاحية*", "الكمية الافتتاحية صفر", "warning");
    if (!barcode) capture("الباركود", "الباركود فارغ", "warning");
    if (matchedId !== null && options.mode === "create_update" && (qty ?? 0) > 0)
      capture(
        "الكمية الافتتاحية*",
        "الكمية تتجاهل للمنتج الموجود ولن تتغير",
        "warning",
      );

    const hasError = rowIssues.some((issue) => issue.severity === "error");
    let action: ImportRowPreview["action"] = "error";
    if (!hasError) {
      action = matchedId !== null && options.mode === "create_update" ? "update" : "new";
      if (action === "new") {
        counts.new += 1;
        if (qty && cost !== null) openingValue += qty * cost;
      } else counts.updated += 1;
    } else counts.errors += 1;
    counts.warnings += rowIssues.filter((issue) => issue.severity === "warning").length;

    previews.push({
      row: line,
      name,
      category,
      barcode,
      sku,
      cost_piasters: cost ?? 0,
      sale_piasters: sale ?? 0,
      min_sale_piasters: minSale,
      opening_qty: qty ?? 0,
      min_qty: minQty ?? 0,
      notes: values.notes ?? "",
      action,
      matched_product_id: matchedId,
    });
  }

  return {
    token: "",
    file_name: fileName,
    file_hash: hash,
    mode: options.mode,
    create_categories: options.create_categories,
    counts,
    opening_value_piasters: openingValue,
    issues,
    rows: previews,
    duplicate_file: duplicateBatch(db, hash),
  };
}

function storePreview(db: Db, input: {
  fileName: string;
  hash: string;
  options: ImportOptions;
  preview: ImportPreview;
  rows: RawRow[];
}): ImportPreview {
  const token = randomBytes(24).toString("hex");
  for (const [key, entry] of previews) {
    if (Date.now() - entry.createdAt > PREVIEW_TTL_MS) previews.delete(key);
  }
  previews.set(token, {
    fileName: input.fileName,
    hash: input.hash,
    options: input.options,
    preview: input.preview,
    rows: input.rows,
    dataSignature: dataSignature(db),
    createdAt: Date.now(),
  });
  return { ...input.preview, token };
}

/** Dry run: reads the file and the database, writes nothing. */
export async function previewImport(
  db: Db,
  buffer: Buffer,
  fileName: string,
  options: ImportOptions,
): Promise<ImportPreview> {
  if (!buffer.length) throw Errors.importFileMissing();
  if (buffer.length > MAX_FILE_BYTES) throw Errors.importFileTooLarge();
  const hash = createHash("sha256").update(buffer).digest("hex");
  let parsed: { rows: RawRow[]; skipped: number };
  try {
    parsed = parseRows(await sheetRows(buffer, fileName));
  } catch (error) {
    throw error instanceof Error &&
      (error as Error & { code?: string }).code === "IMPORT_TEMPLATE_INVALID"
      ? error
      : Errors.importTemplateInvalid(
          error instanceof Error ? error.message : "تعذر قراءة الملف",
        );
  }
  const preview = validate(db, parsed.rows, parsed.skipped, options, hash, fileName);
  return storePreview(db, { fileName, hash, options, preview, rows: parsed.rows });
}

function requirePreview(token: string, hash: string): CacheEntry {
  const entry = previews.get(token);
  if (!entry || entry.hash !== hash || Date.now() - entry.createdAt > PREVIEW_TTL_MS)
    throw Errors.importTokenInvalid();
  return entry;
}

function insertNamedCategory(db: Db, name: string, ids: Map<string, number>): number {
  const existing = ids.get(name);
  if (existing !== undefined) return existing;
  db.prepare("INSERT INTO categories(name, is_active) VALUES (?, 1)").run(name);
  const id = lastInsertRowid(db);
  ids.set(name, id);
  return id;
}

export function executeImport(
  db: Db,
  token: string,
  hash: string,
  meta: Actor,
): { batch_id: number; counts: ImportPreview["counts"]; opening_value_piasters: number } {
  const entry = requirePreview(token, hash);
  const at = new Date().toISOString();
  return db.transaction(() => {
    if (dataSignature(db) !== entry.dataSignature) throw Errors.importStale();
    const current = validate(
      db,
      entry.rows,
      entry.preview.counts.skipped,
      entry.options,
      entry.hash,
      entry.fileName,
    );
    if (
      JSON.stringify({ ...current, token: "" }) !==
      JSON.stringify({ ...entry.preview, token: "" })
    )
      throw Errors.importStale();
    if (current.counts.errors > 0) throw Errors.importHasErrors();
    const validRows = entry.preview.rows.filter((row) => row.action !== "error");
    if (!validRows.length) throw Errors.importNoValidRows();

    const counts = entry.preview.counts;
    db.prepare(
      `INSERT INTO import_batches(file_name, file_hash, mode, create_categories,
         new_count, updated_count, skipped_count, error_count, warning_count,
         opening_value, created_by_user_id, created_by_device_id, created_at, status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'completed')`,
    ).run(
      entry.fileName,
      entry.hash,
      entry.options.mode,
      entry.options.create_categories ? 1 : 0,
      counts.new,
      counts.updated,
      counts.skipped,
      counts.errors,
      counts.warnings,
      entry.preview.opening_value_piasters,
      meta.userId ?? null,
      meta.deviceId ?? null,
      at,
    );
    const batch = lastInsertRowid(db);
    const categoryIds = new Map<string, number>();
    for (const row of db
      .prepare("SELECT id, name FROM categories")
      .all() as Array<{ id: number; name: string }>) {
      categoryIds.set(row.name, row.id);
    }
    const itemInsert = db.prepare(
      `INSERT INTO import_batch_items(batch_id, product_id, action, lot_id, opening_qty, unit_cost, notes)
       VALUES (?,?,?,?,?,?,?)`,
    );

    for (const row of validRows) {
      let categoryId = categoryIds.get(row.category);
      if (categoryId === undefined && entry.options.create_categories) {
        categoryId = insertNamedCategory(db, row.category, categoryIds);
      }
      let productId: number;
      let lotId: number | null = null;
      if (row.action === "update" && row.matched_product_id !== null) {
        productId = row.matched_product_id;
        const before = db
          .prepare(
            "SELECT name, category_id, cost_price, sale_price, min_qty FROM products WHERE id = ?",
          )
          .get(productId) as Record<string, unknown>;
        db.prepare(
          `UPDATE products SET name = ?, category_id = ?, cost_price = ?, sale_price = ?, min_qty = ?
           WHERE id = ?`,
        ).run(
          row.name,
          categoryId ?? null,
          row.cost_piasters,
          row.sale_piasters,
          row.min_qty,
          productId,
        );
        audit(db, {
          action: "product.import_update",
          entity: "product",
          entityId: productId,
          before,
          after: {
            name: row.name,
            category_id: categoryId ?? null,
            cost_price: row.cost_piasters,
            sale_price: row.sale_piasters,
            min_qty: row.min_qty,
          },
          ...meta,
        });
      } else {
        db.prepare(
          `INSERT INTO products(name, sku, barcode, type, category_id, cost_price, sale_price, qty, min_qty)
           VALUES (?,?,?,'accessory',?,?,?,0,?)`,
        ).run(
          row.name,
          row.sku || null,
          row.barcode || null,
          categoryId ?? null,
          row.cost_piasters,
          row.sale_piasters,
          row.min_qty,
        );
        productId = lastInsertRowid(db);
        if (!row.sku)
          db.prepare("UPDATE products SET sku = ? WHERE id = ?").run(
            `PRD-${String(productId).padStart(6, "0")}`,
            productId,
          );
        if (row.opening_qty > 0) {
          db.prepare(
            `INSERT INTO stock_movements(product_id, qty_change, reason, ref_type, ref_id, unit_cost, at)
             VALUES (?,?,'import_opening','import_batch',?,?,?)`,
          ).run(productId, row.opening_qty, batch, row.cost_piasters, at);
          insertStockLot(db, {
            product_id: productId,
            purchase_item_id: null,
            received_at: at,
            qty: row.opening_qty,
            unit_cost: row.cost_piasters,
          });
          lotId = lastInsertRowid(db);
        }
      }
      itemInsert.run(
        batch,
        productId,
        row.action === "update" ? "updated" : "new",
        lotId,
        row.opening_qty,
        row.cost_piasters,
        row.notes || null,
      );
    }

    db.prepare(
      `UPDATE products SET qty = (
         SELECT COALESCE(SUM(qty_change), 0) FROM stock_movements WHERE product_id = products.id
       ) WHERE id IN (SELECT product_id FROM import_batch_items WHERE batch_id = ?)`,
    ).run(batch);
    audit(db, {
      action: "inventory.import",
      entity: "import_batch",
      entityId: batch,
      after: {
        ...counts,
        file_hash: entry.hash,
        opening_value: entry.preview.opening_value_piasters,
      },
      ...meta,
    });
    previews.delete(token);
    return {
      batch_id: batch,
      counts,
      opening_value_piasters: entry.preview.opening_value_piasters,
    };
  })();
}

export function listImportBatches(db: Db) {
  return db
    .prepare(
      `SELECT id, file_name, file_hash, mode, create_categories, new_count, updated_count,
              skipped_count, error_count, warning_count, opening_value, created_at,
              status, cancelled_at
       FROM import_batches ORDER BY id DESC LIMIT 200`,
    )
    .all() as Array<Record<string, unknown>>;
}

const BLOCKER_LABELS: Record<string, string> = {
  sale: "بيع",
  sale_return: "مرتجع بيع",
  purchase: "مشتريات",
  purchase_return: "مرتجع شراء",
  repair: "صيانة",
  stocktake: "جرد",
  movement: "حركة مخزون",
  lot: "دفعة مستهلكة",
};

function cancelBlockers(db: Db, batchId: number): string[] {
  const found = new Map<string, Set<string>>();
  const collect = (rows: Array<{ name: string; kind: string }>) => {
    for (const row of rows) {
      const kinds = found.get(row.name) ?? new Set<string>();
      kinds.add(BLOCKER_LABELS[row.kind] ?? row.kind);
      found.set(row.name, kinds);
    }
  };
  const queries = [
    `SELECT DISTINCT p.name, 'sale' AS kind FROM products p
     JOIN import_batch_items ib ON ib.product_id = p.id
     JOIN sales_items si ON si.product_id = p.id
     JOIN sales_invoices inv ON inv.id = si.invoice_id WHERE ib.batch_id = ?`,
    `SELECT DISTINCT p.name, 'sale_return' AS kind FROM products p
     JOIN import_batch_items ib ON ib.product_id = p.id
     JOIN sales_return_items ri ON ri.product_id = p.id WHERE ib.batch_id = ?`,
    `SELECT DISTINCT p.name, 'purchase' AS kind FROM products p
     JOIN import_batch_items ib ON ib.product_id = p.id
     JOIN purchase_items pi ON pi.product_id = p.id WHERE ib.batch_id = ?`,
    `SELECT DISTINCT p.name, 'purchase_return' AS kind FROM products p
     JOIN import_batch_items ib ON ib.product_id = p.id
     JOIN purchase_return_items ri ON ri.product_id = p.id WHERE ib.batch_id = ?`,
    `SELECT DISTINCT p.name, 'repair' AS kind FROM products p
     JOIN import_batch_items ib ON ib.product_id = p.id
     JOIN repair_parts rp ON rp.product_id = p.id WHERE ib.batch_id = ?`,
    `SELECT DISTINCT p.name, 'stocktake' AS kind FROM products p
     JOIN import_batch_items ib ON ib.product_id = p.id
     JOIN stock_count_items sci ON sci.product_id = p.id WHERE ib.batch_id = ?`,
    `SELECT DISTINCT p.name, 'movement' AS kind FROM products p
     JOIN import_batch_items ib ON ib.product_id = p.id
     JOIN stock_movements sm ON sm.product_id = p.id
     WHERE ib.batch_id = ?
       AND sm.reason NOT IN ('import_opening','opening_balance','import_reversal')`,
    `SELECT DISTINCT p.name, 'lot' AS kind FROM products p
     JOIN import_batch_items ib ON ib.product_id = p.id
     JOIN stock_lots lot ON lot.id = ib.lot_id
     WHERE ib.batch_id = ? AND lot.qty_remaining <> lot.qty_in`,
  ];
  for (const sql of queries) {
    collect(db.prepare(sql).all(batchId) as Array<{ name: string; kind: string }>);
  }
  return [...found.entries()].map(([name, kinds]) => `${name} (${[...kinds].join("، ")})`);
}

export function importBatchDetail(db: Db, id: number) {
  const batch = db
    .prepare("SELECT * FROM import_batches WHERE id = ?")
    .get(id) as Record<string, unknown> | undefined;
  if (!batch) throw Errors.importNotFound();
  const items = db
    .prepare(
      `SELECT ib.id, ib.product_id, p.name AS product_name, ib.action, ib.opening_qty,
              ib.unit_cost, ib.notes, ib.lot_id
       FROM import_batch_items ib JOIN products p ON p.id = ib.product_id
       WHERE ib.batch_id = ? ORDER BY ib.id`,
    )
    .all(id) as Array<Record<string, unknown>>;
  return {
    batch,
    items,
    blockers: batch.status === "completed" ? cancelBlockers(db, id) : [],
  };
}

export function cancelImportBatch(db: Db, id: number, meta: Actor) {
  const at = new Date().toISOString();
  return db.transaction(() => {
    const detail = importBatchDetail(db, id);
    if (detail.batch.status === "cancelled") throw Errors.importAlreadyCancelled();
    if (detail.blockers.length) throw Errors.importCancelBlocked(detail.blockers);
    const reverse = db.prepare(
      `INSERT INTO stock_movements(product_id, qty_change, reason, ref_type, ref_id, unit_cost, at)
       VALUES (?,?,'import_reversal','import_batch',?,?,?)`,
    );
    for (const item of detail.items) {
      const productId = Number(item.product_id);
      if (item.lot_id !== null) {
        const lot = db
          .prepare("SELECT qty_in, qty_remaining FROM stock_lots WHERE id = ?")
          .get(item.lot_id) as { qty_in: number; qty_remaining: number };
        if (lot.qty_remaining !== lot.qty_in)
          throw Errors.importCancelBlocked([String(item.product_name)]);
        db.prepare("UPDATE stock_lots SET qty_remaining = 0 WHERE id = ?").run(item.lot_id);
        reverse.run(productId, -Number(item.opening_qty), id, Number(item.unit_cost), at);
      }
      if (item.action === "new")
        db.prepare("UPDATE products SET is_active = 0 WHERE id = ?").run(productId);
    }
    db.prepare(
      `UPDATE products SET qty = (
         SELECT COALESCE(SUM(qty_change), 0) FROM stock_movements WHERE product_id = products.id
       ) WHERE id IN (SELECT product_id FROM import_batch_items WHERE batch_id = ?)`,
    ).run(id);
    db.prepare(
      `UPDATE import_batches SET status = 'cancelled', cancelled_at = ?, cancelled_by_user_id = ?
       WHERE id = ?`,
    ).run(at, meta.userId ?? null, id);
    audit(db, {
      action: "inventory.import_cancelled",
      entity: "import_batch",
      entityId: id,
      ...meta,
    });
    return { ok: true as const };
  })();
}

async function xlsxBuffer(workbook: ExcelJS.Workbook): Promise<Buffer> {
  const data = await workbook.xlsx.writeBuffer();
  return Buffer.from(data as unknown as Uint8Array);
}

export async function buildTemplate(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("المنتجات", { views: [{ state: "normal", rightToLeft: true }] });
  sheet.columns = PRODUCT_IMPORT_HEADERS.map((header) => ({
    header,
    key: header,
    width: header.includes("الاسم") ? 24 : 18,
  }));
  sheet.addRow([
    EXAMPLE_NAME,
    "إكسسوارات",
    "1234567890123",
    "CH-EXAMPLE",
    "25",
    "60",
    "55",
    "10",
    "5",
    EXAMPLE_NOTE,
  ]);
  sheet.getRow(1).font = { bold: true };
  sheet.getRow(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFE8EEFF" },
  };
  sheet.views = [{ state: "frozen", ySplit: 1, rightToLeft: true }];
  sheet.autoFilter = { from: "A1", to: "J1" };

  const instructions = workbook.addWorksheet("تعليمات", { views: [{ state: "normal", rightToLeft: true }] });
  instructions.getColumn(1).width = 120;
  IMPORT_INSTRUCTIONS.forEach((line, index) => {
    instructions.getCell(index + 1, 1).value = `${index + 1}. ${line}`;
  });
  instructions.getCell(IMPORT_INSTRUCTIONS.length + 2, 1).value =
    `صف المثال في ورقة المنتجات يُتجاهل تلقائيًا؛ يمكن تركه أو حذفه. (${EXAMPLE_NOTE})`;
  return await xlsxBuffer(workbook);
}

export async function buildErrorFile(token: string): Promise<Buffer> {
  const entry = previews.get(token);
  if (!entry) throw Errors.importTokenInvalid();
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("المنتجات", { views: [{ state: "normal", rightToLeft: true }] });
  sheet.columns = [...PRODUCT_IMPORT_HEADERS, "السبب"].map((header) => ({
    header,
    key: header,
    width: 20,
  }));
  for (const row of entry.preview.rows) {
    const reasons = entry.preview.issues
      .filter((issue) => issue.row === row.row)
      .map(
        (issue) => `${issue.severity === "error" ? "خطأ" : "تحذير"}: ${issue.message_ar}`,
      );
    if (!reasons.length) continue;
    sheet.addRow([
      row.name,
      row.category,
      row.barcode,
      row.sku,
      row.cost_piasters / 100,
      row.sale_piasters / 100,
      row.min_sale_piasters === null ? "" : row.min_sale_piasters / 100,
      row.opening_qty,
      row.min_qty,
      row.notes,
      reasons.join("؛ "),
    ]);
  }
  sheet.getRow(1).font = { bold: true };
  return await xlsxBuffer(workbook);
}
