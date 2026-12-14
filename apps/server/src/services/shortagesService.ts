import ExcelJS from "exceljs";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as repo from "../repositories/inventoryRepository.js";

export function getShortages(
  db: Db,
  input: { search: string; supplier_id?: number; category_id?: number; status?: "all" | "out" | "low"; page: number; page_size: number },
) {
  return repo.listShortages(db, {
    search: input.search,
    supplierId: input.supplier_id,
    categoryId: input.category_id,
    status: input.status,
    page: input.page,
    pageSize: input.page_size,
  });
}

function cairoDate(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function shopName(db: Db): string {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'shop_name'").get() as
    | { value: string }
    | undefined;
  return row?.value?.trim() || "Cashier";
}

function safeSheetName(name: string, used: Set<string>): string {
  let base = name.replace(/[\[\]:*?/\\]/g, " ").replace(/\s+/g, " ").trim() || "ورقة";
  if (base.length > 31) base = base.slice(0, 31).trim() || "ورقة";
  let candidate = base;
  let n = 2;
  while (used.has(candidate)) {
    const suffix = ` (${n})`;
    candidate = `${base.slice(0, Math.max(1, 31 - suffix.length)).trim()}${suffix}`;
    n += 1;
  }
  used.add(candidate);
  return candidate;
}

async function xlsxBuffer(workbook: ExcelJS.Workbook): Promise<Buffer> {
  const data = await workbook.xlsx.writeBuffer();
  return Buffer.from(data as unknown as Uint8Array);
}

export async function buildShortagesExport(
  db: Db,
  input: { items: Array<{ product_id: number; qty_requested: number }>; include_last_cost: boolean },
  now = new Date(),
): Promise<Buffer> {
  const ids = input.items.map((i) => i.product_id);
  const uniqueIds = [...new Set(ids)];
  const rows = repo.getProductsForShortageExport(db, uniqueIds);
  const byId = new Map(rows.map((r) => [r.product_id, r]));
  for (const id of uniqueIds) {
    if (!byId.has(id)) {
      throw Errors.productNotFound();
    }
  }

  // Preserve client order but use server data. Merge duplicate product_ids by summing qty.
  const qtyById = new Map<number, number>();
  for (const item of input.items) {
    qtyById.set(item.product_id, (qtyById.get(item.product_id) ?? 0) + item.qty_requested);
  }
  const orderedIds = uniqueIds;

  type ExportRow = {
    name: string;
    barcode: string | null;
    qty_requested: number;
    last_unit_cost: number | null;
    supplier_name: string | null;
  };
  const exportRows: ExportRow[] = orderedIds.map((id) => {
    const row = byId.get(id)!;
    return {
      name: row.name,
      barcode: row.barcode,
      qty_requested: qtyById.get(id)!,
      last_unit_cost: row.last_unit_cost,
      supplier_name: row.last_supplier_name?.trim() || null,
    };
  });

  const groups = new Map<string, { supplier_name: string | null; rows: ExportRow[] }>();
  for (const row of exportRows) {
    const key = row.supplier_name ?? "__none__";
    const group = groups.get(key) ?? { supplier_name: row.supplier_name, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }

  // Sort groups: named suppliers alphabetically, "بدون مورد" last.
  const sortedGroups = [...groups.values()].sort((a, b) => {
    if (a.supplier_name === null && b.supplier_name === null) return 0;
    if (a.supplier_name === null) return 1;
    if (b.supplier_name === null) return -1;
    return a.supplier_name.localeCompare(b.supplier_name, "ar");
  });

  const workbook = new ExcelJS.Workbook();
  const usedNames = new Set<string>();
  const date = cairoDate(now);
  const name = shopName(db);

  for (const group of sortedGroups) {
    const sheetLabel = group.supplier_name ?? "بدون مورد";
    const sheet = workbook.addWorksheet(safeSheetName(sheetLabel, usedNames), {
      views: [{ state: "normal", rightToLeft: true }],
    });

    const colCount = input.include_last_cost ? 5 : 4;
    // Header info row
    sheet.mergeCells(1, 1, 1, colCount);
    const titleCell = sheet.getCell(1, 1);
    titleCell.value = `${name} — النواقص — ${date}`;
    titleCell.font = { bold: true, size: 12 };
    titleCell.alignment = { horizontal: "right" };

    // Supplier name row
    sheet.mergeCells(2, 1, 2, colCount);
    const supplierCell = sheet.getCell(2, 1);
    supplierCell.value = `المورد: ${sheetLabel}`;
    supplierCell.alignment = { horizontal: "right" };

    const headers = ["م", "الصنف", "الباركود", "الكمية المطلوبة"];
    if (input.include_last_cost) headers.push("آخر سعر شراء");
    headers.push("ملاحظات");

    // Adjust columns: when include_last_cost, we have 6 columns total
    const headerRowIndex = 3;
    const actualHeaders = ["م", "الصنف", "الباركود", "الكمية المطلوبة", ...(input.include_last_cost ? ["آخر سعر شراء"] : []), "ملاحظات"];
    const headerRow = sheet.getRow(headerRowIndex);
    actualHeaders.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EEFF" } };
      cell.alignment = { horizontal: "center" };
    });

    const widths = [6, 28, 18, 14, ...(input.include_last_cost ? [14] : []), 20];
    widths.forEach((w, i) => {
      sheet.getColumn(i + 1).width = w;
    });

    group.rows.forEach((row, idx) => {
      const r = sheet.getRow(headerRowIndex + 1 + idx);
      const values: Array<string | number> = [idx + 1, row.name, row.barcode ?? "", row.qty_requested];
      if (input.include_last_cost) {
        values.push(row.last_unit_cost != null ? row.last_unit_cost / 100 : "");
      }
      values.push(""); // ملاحظات
      values.forEach((v, i) => {
        const cell = r.getCell(i + 1);
        cell.value = v;
        if (i === 0 || i === 3 || (input.include_last_cost && i === 4)) {
          cell.alignment = { horizontal: "center" };
        }
      });
    });

    sheet.views = [{ state: "frozen", ySplit: headerRowIndex, rightToLeft: true }];
    if (group.rows.length > 0) {
      const lastCol = String.fromCharCode(64 + actualHeaders.length); // works for <= 26 cols
      sheet.autoFilter = { from: `A${headerRowIndex}`, to: `${lastCol}${headerRowIndex}` };
    }
  }

  // If somehow no groups (shouldn't happen due to validation), create an empty sheet.
  if (workbook.worksheets.length === 0) {
    const sheet = workbook.addWorksheet("النواقص", { views: [{ state: "normal", rightToLeft: true }] });
    sheet.getCell(1, 1).value = "لا توجد أصناف";
  }

  return await xlsxBuffer(workbook);
}
