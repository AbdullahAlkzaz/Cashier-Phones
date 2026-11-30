import { z } from "zod";

/** Arabic column names are the only accepted header aliases; one example row sits under them. */
export const PRODUCT_IMPORT_HEADERS = [
  "الاسم*",
  "التصنيف*",
  "الباركود",
  "الكود",
  "التكلفة* (بالجنيه)",
  "سعر البيع* (بالجنيه)",
  "الحد الأدنى لسعر البيع",
  "الكمية الافتتاحية*",
  "حد التنبيه",
  "الملاحظات",
] as const;

export const IMPORT_INSTRUCTIONS = [
  "املأ الاسم والتصنيف والتكلفة وسعر البيع والكمية الافتتاحية لكل منتج.",
  "المبالغ بالجنيه المصري، ويُقبل كسر حتى قرشين. الأرقام العربية والهندية تُحوَّل تلقائيًا.",
  "اترك الباركود والكود فارغين للمنتجات الجديدة التي لا تملكهما.",
  "في وضع «إضافة وتحديث» تُطابق الأجهزة بالباركود أولًا ثم بالكود، ولا تتغير كمية منتج موجود أبدًا.",
] as const;

export const importModeSchema = z.enum(["create_only", "create_update"]);

export const importOptionsSchema = z.object({
  mode: importModeSchema,
  create_categories: z.boolean().default(false),
});

export const importExecuteSchema = z.object({
  token: z.string().trim().min(10).max(100),
  file_hash: z.string().regex(/^[a-f0-9]{64}$/, "hash الملف غير صالح"),
});

export const importTokenQuerySchema = z.object({
  token: z.string().trim().min(10).max(100),
});

export const importBatchIdSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export type ImportMode = z.infer<typeof importModeSchema>;
export type ImportOptions = z.infer<typeof importOptionsSchema>;
export type ImportSeverity = "error" | "warning";

export interface ImportIssue {
  row: number;
  field: string;
  message_ar: string;
  severity: ImportSeverity;
}

export interface ImportRowPreview {
  row: number;
  name: string;
  category: string;
  barcode: string;
  sku: string;
  cost_piasters: number;
  sale_piasters: number;
  min_sale_piasters: number | null;
  opening_qty: number;
  min_qty: number;
  notes: string;
  action: "new" | "update" | "skip" | "error";
  matched_product_id: number | null;
}

export interface ImportPreview {
  token: string;
  file_name: string;
  file_hash: string;
  mode: ImportMode;
  create_categories: boolean;
  counts: {
    new: number;
    updated: number;
    skipped: number;
    errors: number;
    warnings: number;
  };
  opening_value_piasters: number;
  issues: ImportIssue[];
  rows: ImportRowPreview[];
  duplicate_file: boolean;
}
