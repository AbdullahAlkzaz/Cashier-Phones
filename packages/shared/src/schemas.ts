import { z } from "zod";

export const setupSchema = z.object({
  password: z.string().min(8, "كلمة السر يجب ألا تقل عن 8 أحرف").max(128),
  shop_name: z.string().trim().max(120).optional(),
});

export const unlockSchema = z.object({ password: z.string().min(1).max(128) });

export const resetSchema = z.object({
  recovery_code: z.string().min(8).max(64),
  new_password: z.string().min(8).max(128),
});

/** Settings keys that may be changed from the UI (owner only). Secrets are never exposed. */
export const EDITABLE_SETTING_KEYS = [
  "shop_name",
  "shop_phone",
  "shop_phone2",
  "shop_address",
  "logo_path",
  "receipt_footer",
  "warranty_text",
  "qr_enabled",
  "qr_value",
  "qr_caption",
  "tax_enabled",
  "tax_rate_bp",
  "receipt_printer_connection",
  "receipt_printer_host",
  "receipt_printer_port",
  "receipt_printer_usb_name",
  "receipt_paper_dots",
  "label_printer_connection",
  "label_printer_host",
  "label_printer_port",
  "label_printer_usb_name",
  "label_width_mm",
  "label_height_mm",
  "label_gap_mm",
  "label_density",
  "label_speed",
] as const;
export type EditableSettingKey = (typeof EDITABLE_SETTING_KEYS)[number];

export const updateSettingsSchema = z
  .record(z.string(), z.string().max(500))
  .refine(
    (o) =>
      Object.keys(o).every((k) =>
        (EDITABLE_SETTING_KEYS as readonly string[]).includes(k),
      ),
    {
      message: "مفتاح إعداد غير مسموح",
    },
  );

export interface ApiError {
  code: string;
  message_ar: string;
}

export function isValidImei(value: string): boolean {
  if (!/^\d{14,15}$/.test(value)) return false;
  let sum = 0;
  const digits = value.split("").map(Number);
  for (let i = digits.length - 1, position = 0; i >= 0; i--, position++) {
    const digit = digits[i]!;
    const doubled = position % 2 === 1 ? digit * 2 : digit;
    sum += doubled > 9 ? doubled - 9 : doubled;
  }
  return sum % 10 === 0;
}

const optionalText = (max: number) =>
  z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().trim().max(max).optional(),
  );
const piasters = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(20),
});

export const categoryCreateSchema = z.object({
  name: z.string().trim().min(1, "اسم التصنيف مطلوب").max(120),
});
export const categoryUpdateSchema = categoryCreateSchema
  .partial()
  .extend({ is_active: z.boolean().optional() });
export const categoryListSchema = z.object({
  search: z.string().trim().max(120).default(""),
});

export const productCreateSchema = z.object({
  name: z.string().trim().min(1, "اسم المنتج مطلوب").max(200),
  sku: optionalText(80),
  barcode: optionalText(80),
  type: z.enum(["accessory", "spare_part"]).default("accessory"),
  category_id: z.number().int().positive().nullable().optional(),
  cost_price: piasters.default(0),
  sale_price: piasters.default(0),
  min_qty: z
    .number()
    .int()
    .nonnegative()
    .max(Number.MAX_SAFE_INTEGER)
    .default(0),
});
export const productUpdateSchema = productCreateSchema.partial();

const imei = z
  .string()
  .trim()
  .regex(/^\d{14,15}$/, "رقم IMEI يجب أن يتكون من 14 أو 15 رقمًا")
  .refine(isValidImei, "رقم IMEI غير صحيح");
const optionalImei = z.preprocess(
  (value) => (value === "" ? undefined : value),
  imei.optional(),
);

export const phoneCreateSchema = z.object({
  brand: z.string().trim().min(1, "العلامة التجارية مطلوبة").max(80),
  model: z.string().trim().min(1, "الموديل مطلوب").max(120),
  storage: optionalText(40),
  color: optionalText(40),
  imei,
  imei2: optionalImei,
  condition: z.enum(["new", "used"]),
  condition_notes: optionalText(500),
  cost_price: piasters.default(0),
  sale_price: piasters.default(0),
  min_sale_price: piasters.default(0),
});
export const phoneUpdateSchema = phoneCreateSchema
  .omit({ imei: true })
  .partial();

export const productListSchema = paginationSchema.extend({
  search: z.string().trim().max(120).default(""),
  category_id: z.coerce.number().int().positive().optional(),
  type: z.enum(["accessory", "spare_part"]).optional(),
  active: z.enum(["0", "1"]).optional(),
});
export const phoneListSchema = paginationSchema.extend({
  search: z.string().trim().max(120).default(""),
  status: z
    .enum(["in_stock", "sold", "returned_to_supplier", "damaged", "reserved"])
    .optional(),
  condition: z.enum(["new", "used"]).optional(),
});
export const movementListSchema = paginationSchema.extend({
  product_id: z.coerce.number().int().positive().optional(),
  reason: z.string().trim().max(40).optional(),
  q: z.string().trim().max(120).default(""),
  phone_condition: z.enum(["new", "used"]).optional(),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});
export const phoneNewBatchItemSchema = z.object({
  storage: optionalText(40),
  color: optionalText(40),
  serial: optionalText(60),
  imei: imei,
  imei2: optionalImei,
  cost_price: piasters.int().positive(),
  sale_price: piasters.default(0),
});
export const phoneNewBatchSchema = z.object({
  model_name: z.string().trim().min(1, "اسم الموديل مطلوب").max(120).optional(),
  model_id: z.number().int().positive().optional(),
  items: z.array(phoneNewBatchItemSchema).min(1).max(100),
});
export const phoneUsedCreateSchema = z
  .object({
    model_name: z
      .string()
      .trim()
      .min(1, "اسم الموديل مطلوب")
      .max(120)
      .optional(),
    model_id: z.number().int().positive().optional(),
    imei: imei,
    imei2: optionalImei,
    serial: optionalText(60),
    cost_price: piasters.int().positive(),
    sale_price: piasters.default(0),
    min_sale_price: piasters.default(0),
    condition_notes: optionalText(500),
  })
  .refine((v) => v.min_sale_price <= v.sale_price, {
    message: "الحد الأدنى للبيع يجب ألا يزيد عن سعر البيع",
    path: ["min_sale_price"],
  });

export const supplierCreateSchema = z.object({
  name: z.string().trim().min(1, "اسم المورد مطلوب").max(160),
  phone: optionalText(40),
  address: optionalText(300),
  business: optionalText(120),
  notes: optionalText(500),
});
export const supplierListSchema = z.object({
  search: z.string().trim().max(120).default(""),
  status: z.enum(["active", "inactive", "all"]).default("active"),
});
const clearableText = (max: number) => z.string().trim().max(max);
export const supplierUpdateSchema = z
  .object({
    name: z.string().trim().min(1, "اسم المورد مطلوب").max(160).optional(),
    phone: clearableText(40).optional(),
    address: clearableText(300).optional(),
    business: clearableText(120).optional(),
    notes: clearableText(500).optional(),
  })
  .strict();
export const supplierStatusSchema = z
  .object({
    is_active: z.boolean(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const supplierReportRangeSchema = z.object({
  date_from: isoDate.optional(),
  date_to: isoDate.optional(),
});
export const supplierPurchasesQuerySchema = paginationSchema.extend({
  date_from: isoDate.optional(),
  date_to: isoDate.optional(),
  status: z.enum(["posted", "void", "all"]).default("all"),
});
export const supplierTopProductsSchema = supplierReportRangeSchema.extend({
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const supplierPhonesQuerySchema = paginationSchema.extend({
  search: z.string().trim().max(120).default(""),
});

export const purchaseProductItemSchema = z.object({
  kind: z.literal("product"),
  product_id: z.number().int().positive(),
  qty: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  unit_cost: piasters.int().positive(),
});
export const purchasePhoneItemSchema = z.object({
  kind: z.literal("phone"),
  unit_cost: piasters.int().positive(),
  phone: phoneCreateSchema.pick({
    brand: true,
    model: true,
    storage: true,
    color: true,
    imei: true,
    imei2: true,
    condition: true,
    condition_notes: true,
    sale_price: true,
    min_sale_price: true,
  }).extend({ serial: optionalText(60) }),
});
export const purchaseNewProductItemSchema = z.object({
  kind: z.literal("new_product"),
  qty: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  unit_cost: piasters.int().positive(),
  product: z.object({
    name: z.string().trim().min(1, "اسم المنتج مطلوب").max(200),
    sku: optionalText(80),
    barcode: optionalText(80),
    type: z.enum(["accessory", "spare_part"]).default("accessory"),
    category_id: z.number().int().positive().nullable().optional(),
    sale_price: piasters.default(0),
    min_qty: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .default(0),
  }),
});
export const purchaseSellerSchema = z
  .object({
    name: z.string().trim().min(2, "اسم البائع مطلوب").max(160),
    phone: z
      .string()
      .trim()
      .regex(/^[0-9+\s-]{7,20}$/, "رقم تليفون البائع غير صحيح"),
    national_id: z
      .string()
      .trim()
      .regex(/^[23]\d{13}$/, "الرقم القومي يجب أن يتكون من 14 رقمًا"),
  })
  .strict();
export const individualPurchaseListSchema = paginationSchema.extend({
  search: z.string().trim().max(60).default(""),
});
export const individualLookupSchema = z.object({
  phone: z.string().trim().regex(/^[0-9+\s-]{7,20}$/),
});
export const purchaseCreateSchema = z.object({
  request_id: z.string().trim().min(1).max(100).optional(),
  kind: z.enum(["products", "phones"]),
  supplier_id: z.number().int().positive().nullable().optional(),
  new_supplier: supplierCreateSchema.optional(),
  seller: purchaseSellerSchema.optional(),
  invoice_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ الفاتورة غير صحيح"),
  notes: optionalText(1000),
  items: z
    .array(
      z.union([
        purchaseProductItemSchema,
        purchaseNewProductItemSchema,
        purchasePhoneItemSchema,
      ]),
    )
    .min(1)
    .max(100),
});
export const purchaseListSchema = paginationSchema.extend({
  search: z.string().trim().max(40).default(""),
  date_from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  date_to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export const saleProductItemSchema = z.object({
  kind: z.literal("product"),
  product_id: z.number().int().positive(),
  qty: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  unit_price: piasters.int().positive(),
});
export const salePhoneItemSchema = z.object({
  kind: z.literal("phone"),
  phone_id: z.number().int().positive(),
  unit_price: piasters.int().positive(),
});
export const saleCreateSchema = z.object({
  request_id: z.string().trim().min(1).max(100).optional(),
  kind: z.enum(["products", "phones"]),
  invoice_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ الفاتورة غير صحيح"),
  items: z
    .array(z.union([saleProductItemSchema, salePhoneItemSchema]))
    .min(1)
    .max(100),
});
export const saleListSchema = paginationSchema.extend({
  search: z.string().trim().max(40).default(""),
  date_from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  date_to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export const purchaseUpdateSchema = z
  .object({
    supplier_id: z.number().int().positive().optional(),
    notes: optionalText(1000),
    reason: z.string().trim().min(3, "سبب التعديل مطلوب").max(300),
  })
  .strict();
