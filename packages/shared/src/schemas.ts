import { z } from "zod";
import { checkLockPair, lockCodeSchema, lockTypeSchema } from "./lock";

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
  "label_direction",
  "label_offset_x",
  "label_offset_y",
] as const;
export type EditableSettingKey = (typeof EDITABLE_SETTING_KEYS)[number];

const INT_RE = /^-?\d+$/;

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
  )
  .superRefine((obj, ctx) => {
    // Sticker alignment offsets: integer dots, signed, -80..80.
    for (const key of ["label_offset_x", "label_offset_y"] as const) {
      const v = obj[key];
      if (v === undefined) continue;
      const trimmed = v.trim();
      const n = Number(trimmed);
      if (!INT_RE.test(trimmed) || !Number.isInteger(n) || n < -80 || n > 80) {
        ctx.addIssue({ code: "custom", path: [key], message: "الإزاحة يجب أن تكون عددًا صحيحًا من -80 إلى 80" });
      }
    }
    const direction = obj.label_direction;
    if (direction !== undefined && direction !== "0" && direction !== "1") {
      ctx.addIssue({ code: "custom", path: ["label_direction"], message: "الاتجاه يجب أن يكون 0 أو 1" });
    }
    const density = obj.label_density;
    if (density !== undefined) {
      const trimmed = density.trim();
      const n = Number(trimmed);
      if (!INT_RE.test(trimmed) || !Number.isInteger(n) || n < 0 || n > 15) {
        ctx.addIssue({ code: "custom", path: ["label_density"], message: "الكثافة يجب أن تكون عددًا صحيحًا من 0 إلى 15" });
      }
    }
    const speed = obj.label_speed;
    if (speed !== undefined) {
      const trimmed = speed.trim();
      const n = Number(trimmed);
      if (!INT_RE.test(trimmed) || !Number.isInteger(n) || n < 1 || n > 6) {
        ctx.addIssue({ code: "custom", path: ["label_speed"], message: "السرعة يجب أن تكون عددًا صحيحًا من 1 إلى 6" });
      }
    }
    // Label printer either/or: only `lan` or `usb`.
    // Label gap between stickers: numeric, 1..10 mm; job never sends GAP below the real/configured gap.
    const labelGap = obj.label_gap_mm;
    if (labelGap !== undefined) {
      const trimmed = labelGap.trim();
      const n = Number(trimmed);
      if (trimmed === "" || !Number.isFinite(n) || n < 1 || n > 10) {
        ctx.addIssue({ code: "custom", path: ["label_gap_mm"], message: "المسافة بين الاستيكرات يجب أن تكون رقمًا من 1 إلى 10 مم" });
      }
    }
    const labelConn = obj.label_printer_connection;
    if (labelConn !== undefined && labelConn !== "lan" && labelConn !== "usb") {
      ctx.addIssue({ code: "custom", path: ["label_printer_connection"], message: "نوع اتصال طابعة الاستيكر يجب أن يكون شبكة أو USB" });
    }
    const labelPort = obj.label_printer_port;
    if (labelPort !== undefined) {
      const trimmed = labelPort.trim();
      const n = Number(trimmed);
      if (!INT_RE.test(trimmed) || !Number.isInteger(n) || n < 1 || n > 65535) {
        ctx.addIssue({ code: "custom", path: ["label_printer_port"], message: "المنفذ يجب أن يكون عددًا صحيحًا من 1 إلى 65535" });
      }
    }
  });

/** Full label-printer settings (either LAN or USB; unchosen mode may stay empty). */
export const labelPrinterSettingsSchema = z
  .object({
    label_printer_connection: z.enum(["lan", "usb"], { message: "نوع اتصال طابعة الاستيكر يجب أن يكون شبكة أو USB" }).default("lan"),
    label_printer_host: z.string().trim().max(255).default(""),
    label_printer_port: z.coerce.number().int("المنفذ يجب أن يكون عددًا صحيحًا").min(1, "المنفذ يجب أن يكون من 1 إلى 65535").max(65535, "المنفذ يجب أن يكون من 1 إلى 65535").default(9100),
    label_printer_usb_name: z.string().trim().max(127).default(""),
  })
  .superRefine((s, ctx) => {
    if (s.label_printer_connection === "lan") {
      if (!s.label_printer_host.trim()) ctx.addIssue({ code: "custom", path: ["label_printer_host"], message: "عنوان طابعة الاستيكر مطلوب لوضع الشبكة" });
    } else if (s.label_printer_connection === "usb") {
      if (!s.label_printer_usb_name.trim()) ctx.addIssue({ code: "custom", path: ["label_printer_usb_name"], message: "اسم طابعة USB مطلوب لوضع USB" });
    }
  });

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
  /** Used only when creating a product; writes one opening stock movement and FIFO lot. */
  opening_qty: z
    .number()
    .int()
    .nonnegative()
    .max(Number.MAX_SAFE_INTEGER)
    .default(0),
  min_qty: z
    .number()
    .int()
    .nonnegative()
    .max(Number.MAX_SAFE_INTEGER)
    .default(0),
});
const clearableCode = (max: number) =>
  z.preprocess(
    (value) => (value === "" ? null : value),
    z.string().trim().max(max).nullable().optional(),
  );
export const productUpdateSchema = productCreateSchema
  .partial()
  .extend({ barcode: clearableCode(80) });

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
  stock: z.enum(["all", "low", "out"]).optional(),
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

export const shortageListSchema = paginationSchema.extend({
  search: z.string().trim().max(120).default(""),
  supplier_id: z.coerce.number().int().min(0).optional(), // 0 = بدون مورد
  category_id: z.coerce.number().int().positive().optional(),
  status: z.enum(["all", "out", "low"]).default("all"),
  page_size: z.coerce.number().int().min(1).max(200).default(100),
});

export const shortageExportSchema = z.object({
  items: z
    .array(
      z.object({
        product_id: z.coerce.number().int().positive(),
        qty_requested: z.coerce.number().int().min(1),
        supplier_id: z.coerce.number().int().positive().optional(),
      }),
    )
    .min(1)
    .max(500),
  include_last_cost: z.boolean().default(false),
});

export const shortageItemUpsertSchema = z.object({
  product_id: z.coerce.number().int().positive(),
  qty_needed: z.coerce.number().int().min(1),
  supplier_id: z.coerce.number().int().positive().nullable().optional(),
  note: z.string().trim().max(300).optional().default(""),
});

export const shortageItemStatusSchema = z.object({
  status: z.enum(["open", "ordered"]),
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
  brand: optionalText(80),
  model_name: z.string().trim().min(1, "اسم الموديل مطلوب").max(120).optional(),
  model_id: z.number().int().positive().optional(),
  items: z.array(phoneNewBatchItemSchema).min(1).max(100),
});
export const phoneUsedCreateSchema = z
  .object({
    brand: optionalText(80),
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

export const SUPPLIER_CATEGORIES = ["phones", "accessories", "parts"] as const;
export const supplierCategoriesSchema = z
  .array(z.enum(SUPPLIER_CATEGORIES))
  .max(3)
  .refine((values) => new Set(values).size === values.length, {
    message: "لا يمكن تكرار التصنيف",
  });

export const supplierCreateSchema = z.object({
  name: z.string().trim().min(1, "اسم المورد مطلوب").max(160),
  phone: optionalText(40),
  address: optionalText(300),
  business: optionalText(120),
  notes: optionalText(500),
  categories: supplierCategoriesSchema.optional(),
});
export const supplierListSchema = z.object({
  search: z.string().trim().max(120).default(""),
  status: z.enum(["active", "inactive", "all"]).default("active"),
  category: z.enum(SUPPLIER_CATEGORIES).optional(),
  payable_only: z
    .enum(["0", "1"])
    .default("0")
    .transform((value) => value === "1"),
});
const clearableText = (max: number) => z.string().trim().max(max);
export const supplierUpdateSchema = z
  .object({
    name: z.string().trim().min(1, "اسم المورد مطلوب").max(160).optional(),
    phone: clearableText(40).optional(),
    address: clearableText(300).optional(),
    business: clearableText(120).optional(),
    notes: clearableText(500).optional(),
    categories: supplierCategoriesSchema.optional(),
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
/** One read-only query for the supplier account statement. */
export const supplierStatementQuerySchema = supplierReportRangeSchema.extend({
  status: z.enum(["all", "paid", "unpaid"]).default("all"),
});

/* ── Read response contracts ─────────────────────────────────────────────────
 * The server validates its replies with these and the renderer parses every
 * response with the same schemas. A shape change can no longer reach a tab as
 * an incomplete object and crash the whole page.
 */
const moneyField = z.number().int();
export const supplierStatementLineSchema = z.object({
  key: z.string(),
  date: isoDate,
  type: z.enum(["purchase", "payment", "return", "schedule"]),
  number: z.number().int().nullable(),
  amount: moneyField,
  balance_after: moneyField,
  /** Read-only extras for display: full UTC timestamp, invoice creation time, actual refund. */
  at: z.string().optional(),
  created_at: z.string().nullable().optional(),
  refund_amount: moneyField.optional(),
  /** Read-only return document number and how much of it reduced the supplier debt. */
  return_number: z.number().int().optional(),
  debt_reduction: moneyField.optional(),
  /** Read-only item count so a zero-value return can still say how many pieces came back. */
  item_count: z.number().int().optional(),
  /** Read-only origin of a payment transaction; "purchase_invoice" means it happened at creation. */
  origin: z.string().nullable().optional(),
  method: z.string().nullable(),
  /** Stable account code for display labels; never compared by Arabic name. */
  method_code: z.string().nullable().optional(),
  status: z.enum(["paid", "unpaid", "scheduled"]),
  recorder: z.string().nullable(),
  note: z.string().nullable(),
  schedule_date: isoDate.nullable(),
});
export const supplierStatementSchema = z.object({
  supplier: z.object({ id: z.number().int(), name: z.string() }),
  invoices: z.array(
    z.object({
      id: z.number().int(),
      number: z.number().int(),
      invoice_date: isoDate,
      total: moneyField,
      paid: moneyField,
      returned: moneyField,
      remaining: moneyField,
    }),
  ),
  total_remaining: moneyField,
  lines: z.array(supplierStatementLineSchema),
  cards: z.object({
    purchases: moneyField,
    returns: moneyField,
    paid: moneyField,
    remaining: moneyField,
  }),
});
export const supplierSummarySchema = z.object({
  supplier: z.object({ id: z.number().int(), name: z.string() }).passthrough(),
  stats: z.object({
    invoice_count: z.number().int(),
    void_count: z.number().int(),
    total_purchases: moneyField,
    first_invoice_date: isoDate.nullable(),
    last_invoice_date: isoDate.nullable(),
  }),
});
export const supplierScheduleRowSchema = z.object({
  id: z.number().int(),
  supplier_id: z.number().int(),
  due_date: isoDate,
  original_due_date: isoDate,
  postpone_count: z.number().int(),
  amount: moneyField,
  note: z.string().nullable(),
  status: z.enum(["scheduled", "paid", "cancelled"]),
  overdue: z.boolean(),
});
export const supplierScheduleListSchema = z.array(supplierScheduleRowSchema);
export const supplierOverdueAlertSchema = z.object({
  count: z.number().int(),
  total: moneyField,
  items: z.array(
    z.object({
      id: z.number().int(),
      supplier_id: z.number().int(),
      supplier_name: z.string(),
      due_date: isoDate,
      original_due_date: isoDate,
      postpone_count: z.number().int(),
      amount: moneyField,
    }),
  ),
});
export type SupplierStatement = z.infer<typeof supplierStatementSchema>;
export type SupplierStatementLine = z.infer<typeof supplierStatementLineSchema>;
export type SupplierSummary = z.infer<typeof supplierSummarySchema>;
export type SupplierScheduleRow = z.infer<typeof supplierScheduleRowSchema>;
export type SupplierOverdueAlert = z.infer<typeof supplierOverdueAlertSchema>;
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
/** One slice of a (possibly split) payment: an account code and the piasters paid through it. */
export const paymentSplitSchema = z.object({
  account: z.string().trim().regex(/^[a-z0-9_]{2,40}$/, "وسيلة الدفع غير صحيحة"),
  amount: z
    .number()
    .int("المبلغ غير صحيح")
    .positive("المبلغ يجب أن يكون أكبر من صفر")
    .max(Number.MAX_SAFE_INTEGER),
});
export const paymentsSchema = z.array(paymentSplitSchema).min(1).max(5).optional();
/** Sales allow an explicit empty list to mean "fully on credit"; omitted means full cash. */
export const salePaymentsSchema = z.array(paymentSplitSchema).max(5).optional();
// Part B: paying a supplier debt from the shop drawer (or wallets).
export const supplierPaymentCreateSchema = z.object({
  amount: z
    .number()
    .int("المبلغ غير صحيح")
    .positive("المبلغ يجب أن يكون أكبر من صفر")
    .max(Number.MAX_SAFE_INTEGER),
  payments: paymentsSchema,
  note: optionalText(300),
  dry_run: z.boolean().optional(),
  /** When set (on commit), the paid schedule row is linked to this real payment. */
  schedule_id: z.number().int().positive().optional(),
});

/* ── Customer debts ───────────────────────────────────────────────────────────
 * 0034: an opening is a debt document with no cash row. Collections allocate to the
 * oldest open sale invoice or opening, exactly like supplier payments.
 */
export const customerCreateSchema = z.object({
  name: z.string().trim().min(1, "اسم العميل مطلوب").max(160),
  phone: optionalText(40),
  notes: optionalText(500),
  credit_limit: piasters.nullable().default(null),
});
export const customerListSchema = paginationSchema.extend({
  search: z.string().trim().max(120).default(""),
  status: z.enum(["active", "inactive", "all"]).default("active"),
  due_only: z
    .enum(["0", "1"])
    .default("0")
    .transform((value) => value === "1"),
});
export const customerUpdateSchema = z
  .object({
    name: z.string().trim().min(1, "اسم العميل مطلوب").max(160).optional(),
    phone: clearableText(40).optional(),
    notes: clearableText(500).optional(),
    credit_limit: piasters.nullable().optional(),
  })
  .strict();
export const customerStatusSchema = z
  .object({
    is_active: z.boolean(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();
export const customerOpeningCreateSchema = z
  .object({
    opening_date: isoDate.refine((value) => {
      const date = new Date(`${value}T00:00:00Z`);
      return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
    }, "التاريخ غير صحيح"),
    total: z
      .number()
      .int("المبلغ غير صحيح")
      .positive("المبلغ يجب أن يكون أكبر من صفر")
      .max(Number.MAX_SAFE_INTEGER),
    notes: optionalText(300),
  })
  .strict();
const expectedCustomerAllocationSchema = z
  .object({
    doc_type: z.enum(["sales_invoice", "customer_opening"]),
    doc_id: z.number().int().positive(),
    amount: z.number().int().positive("توزيع التحصيل غير صحيح"),
  })
  .strict();
export const customerPaymentCreateSchema = z
  .object({
    amount: z
      .number()
      .int("المبلغ غير صحيح")
      .positive("المبلغ يجب أن يكون أكبر من صفر")
      .max(Number.MAX_SAFE_INTEGER),
    payments: paymentsSchema,
    note: optionalText(300),
    dry_run: z.boolean().optional(),
    /** The exact distribution shown in the dry run; commit rejects a stale preview. */
    expected_allocations: z.array(expectedCustomerAllocationSchema).max(100).optional(),
  })
  .strict();
export const customerStatementQuerySchema = supplierReportRangeSchema.extend({
  status: z.enum(["all", "paid", "unpaid"]).default("all"),
});

const customerStatementLineSchema = z.object({
  key: z.string(),
  date: isoDate,
  type: z.enum(["sale", "opening", "payment", "return"]),
  number: z.number().int().nullable(),
  doc_type: z.enum(["sales_invoice", "customer_opening"]).nullable().optional(),
  doc_id: z.number().int().nullable().optional(),
  amount: moneyField,
  balance_after: moneyField,
  at: z.string().optional(),
  created_at: z.string().nullable().optional(),
  refund_amount: moneyField.optional(),
  debt_reduction: moneyField.optional(),
  origin: z.string().nullable().optional(),
  method: z.string().nullable(),
  method_code: z.string().nullable().optional(),
  status: z.enum(["paid", "unpaid"]),
  recorder: z.string().nullable(),
  note: z.string().nullable(),
});
export const customerStatementSchema = z.object({
  customer: z.object({ id: z.number().int(), name: z.string(), phone: z.string().nullable() }).passthrough(),
  documents: z.array(
    z.object({
      id: z.number().int(),
      doc_type: z.enum(["sales_invoice", "customer_opening"]),
      number: z.number().int(),
      date: isoDate,
      total: moneyField,
      paid: moneyField,
      returned: moneyField,
      remaining: moneyField,
    }),
  ),
  total_remaining: moneyField,
  lines: z.array(customerStatementLineSchema),
  cards: z.object({
    sales: moneyField,
    openings: moneyField,
    returns: moneyField,
    collected: moneyField,
    remaining: moneyField,
  }),
});
export const customerSummarySchema = z.object({
  customer: z.object({ id: z.number().int(), name: z.string() }).passthrough(),
  stats: z.object({
    invoice_count: z.number().int(),
    opening_count: z.number().int(),
    sales_total: moneyField,
    openings_total: moneyField,
    collected: moneyField,
    returned: moneyField,
    remaining: moneyField,
    credit_limit: moneyField.nullable(),
  }),
});
const customerListViewSchema = z
  .object({
    id: z.number().int(),
    name: z.string(),
    phone: z.string().nullable(),
    notes: z.string().nullable().optional(),
    is_active: z.number().int().optional(),
    credit_limit: moneyField.nullable(),
    created_at: z.string().optional(),
    remaining: moneyField,
    oldest_doc_date: isoDate.nullable().optional(),
    document_count: z.number().int().optional(),
  })
  .passthrough();
export const customerListResultSchema = z.object({
  items: z.array(customerListViewSchema),
  page: z.number().int(),
  page_size: z.number().int(),
  total: z.number().int(),
});
const customerDebtViewSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  phone: z.string().nullable(),
  remaining: moneyField,
  credit_limit: moneyField.nullable(),
  oldest_doc_date: isoDate.nullable(),
});
export const customerDebtsResultSchema = z.object({
  items: z.array(customerDebtViewSchema),
  page: z.number().int(),
  page_size: z.number().int(),
  total: z.number().int(),
});
export const searchTypeSchema = z.enum([
  "product",
  "phone",
  "customer",
  "supplier",
  "sale",
  "repair",
]);
export const searchResultSchema = z.object({
  type: searchTypeSchema,
  id: z.number().int(),
  title: z.string(),
  subtitle: z.string().optional(),
  number: z.number().int().optional(),
  route: z.string(),
  exact: z.boolean().optional(),
  score: z.number().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});
export const searchResponseSchema = z.object({
  query: z.string(),
  normalized: z.string(),
  groups: z.record(searchTypeSchema, z.array(searchResultSchema)),
  items: z.array(searchResultSchema),
  total: z.number().int(),
});
export const customerPaymentResultSchema = z.object({
  dry_run: z.boolean(),
  allocations: z.array(
    z.object({
      doc_id: z.number().int(),
      doc_type: z.enum(["sales_invoice", "customer_opening"]),
      number: z.number().int(),
      date: isoDate,
      amount: moneyField,
    }),
  ),
  transaction_id: z.number().int().optional(),
  warning: z
    .object({
      code: z.enum(["SAFE_LOW", "DRAWER_LOW", "WALLET_LOW"]),
      message_ar: z.string(),
    })
    .optional(),
});
export type CustomerStatement = z.infer<typeof customerStatementSchema>;
export type CustomerStatementLine = z.infer<typeof customerStatementLineSchema>;
export type CustomerPaymentResult = z.infer<typeof customerPaymentResultSchema>;

/** Calendar day only. Invalid dates such as 2026-99-99 are rejected at the edge. */
const scheduleDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "التاريخ غير صحيح")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "التاريخ غير صحيح");

export const supplierScheduleCreateSchema = z
  .object({
    due_date: scheduleDateSchema,
    amount: z
      .number()
      .int("المبلغ غير صحيح")
      .positive("المبلغ يجب أن يكون أكبر من صفر")
      .max(Number.MAX_SAFE_INTEGER),
    note: optionalText(300),
  })
  .strict();

export const supplierScheduleUpdateSchema = z
  .object({
    due_date: scheduleDateSchema.optional(),
    amount: z
      .number()
      .int("المبلغ غير صحيح")
      .positive("المبلغ يجب أن يكون أكبر من صفر")
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
    note: optionalText(300),
  })
  .strict();

export const supplierSchedulePostponeSchema = z
  .object({
    due_date: scheduleDateSchema,
    reason: optionalText(300),
  })
  .strict();

export const supplierScheduleCancelSchema = z
  .object({ reason: optionalText(300) })
  .strict();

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
  // Part B: cash posted now (0..total); the rest is supplier debt.
  paid_now: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  payments: paymentsSchema,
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
  supplier_id: z.coerce.number().int().positive().optional(),
  kind: z.enum(["products", "phones"]).optional(),
  payment_status: z.enum(["paid", "partial", "unpaid"]).optional(),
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
  idempotency_key: z.string().uuid().optional(),
  kind: z.enum(["products", "phones"]),
  /** Named party is required when the invoice is not paid in full. */
  customer_id: z.number().int().positive().optional(),
  invoice_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ الفاتورة غير صحيح"),
  items: z
    .array(z.union([saleProductItemSchema, salePhoneItemSchema]))
    .min(1)
    .max(100),
  payments: salePaymentsSchema,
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
  return_filter: z.enum(["all", "none", "has_return"]).default("all"),
});

/** Read-only sales list: every filter is applied server-side, in one query. */
export const salesDashboardListSchema = saleListSchema.extend({
  kind: z.enum(["products", "phones", "mixed"]).optional(),
  category_id: z.coerce.number().int().positive().optional(),
  has_phone: z
    .union([z.boolean(), z.enum(["0", "1"])])
    .transform((value) => value === true || value === "1")
    .optional(),
  payment_method: z.string().trim().max(40).optional(),
  seller_id: z.coerce.number().int().positive().optional(),
  payment_status: z.enum(["paid", "partial", "unpaid"]).optional(),
});

export const purchaseUpdateSchema = z
  .object({
    supplier_id: z.number().int().positive().optional(),
    notes: optionalText(1000),
    reason: z.string().trim().min(3, "سبب التعديل مطلوب").max(300),
  })
  .strict();

// ───────── Returns ─────────
const returnDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ المرتجع غير صحيح");
export const saleReturnItemSchema = z.object({
  sales_item_id: z.number().int().positive(),
  qty: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).default(1),
  restock: z.boolean().default(true),
});
export const saleReturnCreateSchema = z.object({
  request_id: z.string().trim().min(1).max(100).optional(),
  sales_invoice_id: z
    .number({ error: "المرتجع لازم يكون من فاتورة" })
    .int("المرتجع لازم يكون من فاتورة")
    .positive("المرتجع لازم يكون من فاتورة"),
  return_date: returnDate,
  reason: optionalText(300),
  items: z.array(saleReturnItemSchema).min(1).max(100),
  payments: paymentsSchema,
});
export const purchaseReturnItemSchema = z.object({
  purchase_item_id: z.number().int().positive(),
  qty: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).default(1),
});
export const purchaseReturnCreateSchema = z.object({
  request_id: z.string().trim().min(1).max(100).optional(),
  purchase_invoice_id: z.number().int().positive(),
  return_date: returnDate,
  reason: optionalText(300),
  items: z.array(purchaseReturnItemSchema).min(1).max(100),
});


// ───────── Repairs ─────────
const repairText = (max: number) => z.string().trim().max(max);
const repairDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const repairMoney = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);export const repairListSchema = paginationSchema.extend({
  search: z.string().trim().max(40).default(""),
  status: z
    .enum(["all", "open", "work", "received", "in_progress", "ready", "delivered", "cancelled"])
    .default("all"),
  date_from: repairDate.optional(),
  date_to: repairDate.optional(),
});
export const repairCreateSchema = z
  .object({
    request_id: z.string().trim().min(1).max(100).optional(),
    customer_name: repairText(120).min(1),
    customer_phone: repairText(30).min(1),
    device_model: repairText(120).min(1),
    catalog_model_id: z.number().int().positive().optional(),
    fault: repairText(500).min(1),
    accessories: repairText(300).optional(),
    lock_type: lockTypeSchema.optional(),
    lock_code: lockCodeSchema.optional(),
    estimated_price: repairMoney.optional(),
    related_ticket_id: z.number().int().positive().optional(),
    notes: repairText(500).optional(),
  })
  .superRefine(checkLockPair);
export const repairUpdateSchema = z
  .object({
    customer_name: repairText(120).min(1),
    customer_phone: repairText(30).min(1),
    device_model: repairText(120).min(1),
    catalog_model_id: z.number().int().positive().nullable().optional(),
    fault: repairText(500).min(1),
    accessories: repairText(300).nullable(),
    lock_type: lockTypeSchema,
    lock_code: lockCodeSchema.nullable(),
    notes: repairText(500).nullable(),
    estimated_price: repairMoney.nullable(),
    final_price: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, "لا يوجد تغيير")
  .superRefine(checkLockPair);
export const repairStatusSchema = z.object({
  status: z.enum(["in_progress", "ready"]),
});
export const repairPartSchema = z
  .object({
    source: z.enum(["stock", "customer", "external"]).default("stock"),
    product_id: z.number().int().positive().optional(),
    description: repairText(200).optional(),
    qty: z.number().int().positive().max(1000).default(1),
    unit_cost: repairMoney.optional(),
    unit_price: repairMoney.optional(),
    non_returnable: z.boolean().optional(),
  })
  .refine(
    (value) => value.product_id !== undefined || !!value.description?.trim(),
    "اختر منتجًا أو اكتب وصف القطعة",
  )
  .refine(
    (value) =>
      value.source === "stock" ? value.product_id !== undefined : value.product_id === undefined,
    { path: ["source"], message: "مصدر القطعة لا يطابق المنتج المختار" },
  )
  .refine(
    (value) => value.source !== "customer" || !!value.description?.trim(),
    { path: ["description"], message: "اكتب اسم القطعة المصاحبة للجهاز" },
  );
export const repairDepositSchema = z.object({
  request_id: z.string().trim().min(1).max(100).optional(),
  amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  payments: paymentsSchema,
});
export const repairDeliverSchema = z.object({
  final_price: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  payments: paymentsSchema,
});
export const repairCancelSchema = z.object({
  reason: repairText(300).min(1),
  refund_amount: repairMoney.default(0),
  return_part_ids: z.array(z.number().int().positive()).max(100).default([]),
  /** Omitted = refund through the channels the deposit came from. */
  refund_payments: paymentsSchema,
});

// ───────────── Accounts: cashboxes, expenses, daily closing ─────────────
const acctCode = z.string().trim().regex(/^[a-z0-9_]{2,40}$/, "الحساب غير صحيح");
const acctUnit = z.enum(["shop", "repair"], { message: "النشاط غير صحيح" });
const acctDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ غير صحيح");
const acctReason = (max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().max(max).optional(),
  );
const acctPage = z.coerce.number().int().min(1).default(1);
const acctPageSize = z.coerce.number().int().min(1).max(100).default(25);

export const ledgerQuerySchema = z.object({
  page: acctPage,
  pageSize: acctPageSize,
  kind: z.string().max(30).optional(),
  from: acctDate.optional(),
  to: acctDate.optional(),
});

/** Live all-accounts feed. Cursor by id; limit is capped, never rejected. */
export const activityQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).default(25).transform((v) => Math.min(v, 50)),
  after_id: z.coerce.number().int().positive().optional(),
  account: acctCode.optional(),
});

export const expenseCreateSchema = z.object({
  account: acctCode,
  category_id: z.number().int().positive("اختر تصنيف المصروف"),
  business_unit: acctUnit.optional(),
  amount: z.number().int("المبلغ غير صحيح").positive("المبلغ يجب أن يكون أكبر من صفر").max(Number.MAX_SAFE_INTEGER),
  description: acctReason(300),
});

/** Read-only list of the signed-in user's own expenses for today (Cairo day). */
export const myExpensesQuerySchema = z.object({
  page: acctPage,
  pageSize: acctPageSize,
});

/** Expense receipt images are served through a permission-checked path, never as raw paths. */
export const expenseImageQuerySchema = z.object({
  variant: z.enum(["thumb", "full"]).optional().default("thumb"),
});

export const adjustmentCreateSchema = z.object({
  account: acctCode,
  direction: z.enum(["in", "out"], { message: "الاتجاه غير صحيح" }),
  amount: z.number().int("المبلغ غير صحيح").positive("المبلغ يجب أن يكون أكبر من صفر").max(Number.MAX_SAFE_INTEGER),
  reason: z.string().trim().min(3, "اكتب سبب التسوية").max(300),
  business_unit: acctUnit.optional(),
});

const denominationCountSchema = z.object({
  packs: z.number().int("عدد الباكو غير صحيح").nonnegative("عدد الباكو لا يمكن أن يكون سالباً"),
  loose: z.number().int("عدد الفراكشن غير صحيح").nonnegative("عدد الفراكشن لا يمكن أن يكون سالباً"),
}).strict();

export const cashCountV2Schema = z.object({
  v: z.literal(2),
  counts: z.object({
    "20000": denominationCountSchema,
    "10000": denominationCountSchema,
    "5000": denominationCountSchema,
    "2000": denominationCountSchema,
    "1000": denominationCountSchema,
    "500": denominationCountSchema,
    "100": denominationCountSchema,
    "50": denominationCountSchema,
    "25": denominationCountSchema,
  }).strict(),
}).strict();

/** Legacy denomination shape (v1): pound keys + optional loose piasters. Kept for reading old rows only. */
export const denominationsLegacySchema = z.record(z.string(), z.number().int().nonnegative());

export const denominationsSchema = z.union([cashCountV2Schema, denominationsLegacySchema]).nullable();

const actualCashSchema = z.number().int("المبلغ غير صحيح").nonnegative("المبلغ لا يمكن أن يكون سالباً").max(Number.MAX_SAFE_INTEGER);
const lastTxIdSchema = z.number().int("حالة الحساب غير صحيحة").nonnegative("حالة الحساب غير صحيحة");

export const closingCreateSchema = z.union([
  z.object({
    account: acctCode,
    denominations: cashCountV2Schema,
    last_tx_id: lastTxIdSchema,
    reason: acctReason(300),
  }).strict(),
  z.object({
    account: acctCode,
    actual_cash: actualCashSchema,
    last_tx_id: lastTxIdSchema,
    reason: acctReason(300),
  }).strict(),
]);

/** Owner-only main-safe count. Optional, does not block the daily closing of a drawer. */
export const mainSafeCountSchema = z.union([
  z.object({
    denominations: cashCountV2Schema,
    reason: acctReason(300),
  }).strict(),
  z.object({
    actual_cash: actualCashSchema,
    reason: acctReason(300),
  }).strict(),
]);

export const closingListSchema = z.object({ page: acctPage, pageSize: acctPageSize });
export const closingReviewSchema = z.object({ note: acctReason(300) });
export const closingReopenSchema = z.object({
  reason: z.string().trim().min(3, "اكتب سبب إعادة الفتح").max(300),
});

// ───────────── Payment channels (wallet / InstaPay accounts) + wallet-service closing ─────────────
export const walletBrandSchema = z.enum(
  ["vodafone", "etisalat", "orange", "we", "instapay", "fawry", "other"],
  { message: "الشركة غير صحيحة" },
);

// ───────── Wallet accounts: channel identifier normalization + holder name (0017) ─────────
export const INSTAPAY_ADDRESS_RE = /^[a-z0-9._-]{2,40}@[a-z0-9.-]{2,30}$/;

export function toAsciiDigits(value: string): string {
  let out = "";
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x0660 && code <= 0x0669) out += String.fromCharCode(code - 0x0660 + 0x30);
    else if (code >= 0x06f0 && code <= 0x06f9) out += String.fromCharCode(code - 0x06f0 + 0x30);
    else out += ch;
  }
  return out;
}

/** Egyptian mobile in canonical form: `0` + 10 digits (11 chars). Accepts spaces, Arabic digits, +/− prefixes. */
export function normalizeEgyptMobile(value: string): string | null {
  const v = toAsciiDigits(value).replace(/\D/g, "");
  if (v.startsWith("0020")) return `0${v.slice(4)}`;
  if (v.startsWith("20") && v.length === 12) return `0${v.slice(2)}`;
  return /^0\d{10}$/.test(v) ? v : null;
}

export function isEgyptMobile(value: string): boolean {
  return normalizeEgyptMobile(value) !== null;
}

/**
 * Normalized channel identifier: wallet = Egyptian mobile; instapay = phone (same mobile rules)
 * or address (lowercased). Returns the normalized value, or null when the value is invalid.
 */
export function normalizeChannelIdentifier(type: "wallet" | "instapay", value: string): string | null {
  const v = value.trim();
  if (type === "wallet") return normalizeEgyptMobile(v);
  const cleaned = toAsciiDigits(v.replace(/\s/g, ""));
  if (/^[0-9+\-]+$/.test(cleaned)) {
    // Phone-shaped value: must be a valid Egyptian mobile.
    const phone = normalizeEgyptMobile(v);
    return phone ?? null;
  }
  const addr = v.toLowerCase();
  return INSTAPAY_ADDRESS_RE.test(addr) ? addr : null;
}

export function channelIdentifierError(type: "wallet" | "instapay", value: string): string | null {
  return normalizeChannelIdentifier(type, value) === null
    ? type === "wallet"
      ? "رقم الموبايل غير صحيح: اكتب رقم موبايل مصري مثل 01009993570"
      : "أدخل رقم موبايل مصري أو عنوانًا بصيغة name@bank (مثال: متجري@instapay)"
    : null;
}

const channelHolderNameSchema = z
  .string()
  .trim()
  .max(60, "اسم صاحب الحساب طويل جداً")
  .regex(/^[^\x00-\x1f\x7f]*$/, "اسم صاحب الحساب غير صحيح")
  .nullable()
  .optional();

export const channelCreateSchema = z
  .object({
    type: z.enum(["wallet", "instapay"], { message: "نوع القناة غير صحيح" }),
    name: z.string().trim().min(2, "اسم القناة مطلوب").max(60),
    identifier: z.string().trim().min(3, "اكتب الرقم أو العنوان").max(60),
    is_service: z.boolean().default(false),
    brand: walletBrandSchema.optional(),
    // Opening balance in piasters; posted as an adjustment transaction at creation.
    opening_balance: z
      .number()
      .int("الرصيد الافتتاحي يجب أن يكون عدداً صحيحاً")
      .min(0, "الرصيد الافتتاحي يجب أن يكون أكبر من أو يساوي الصفر")
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
    holder_name: channelHolderNameSchema,
  })
  .superRefine((v, ctx) => {
    const msg = channelIdentifierError(v.type, v.identifier);
    if (msg) ctx.addIssue({ code: "custom", path: ["identifier"], message: msg });
  });
export const channelUpdateSchema = z
  .object({
    name: z.string().trim().min(2, "اسم القناة مطلوب").max(60).optional(),
    identifier: z.string().trim().min(3, "اكتب الرقم أو العنوان").max(60).optional(),
    is_active: z.boolean().optional(),
    is_service: z.boolean().optional(),
    brand: walletBrandSchema.optional(),
    holder_name: channelHolderNameSchema,
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "لا يوجود تغيير");
export const serviceClosingSchema = z.object({
  entries: z
    .array(
      z.object({
        account: acctCode,
        actual: z
          .number()
          .int("المبلغ غير صحيح")
          .nonnegative("المبلغ لا يمكن أن يكون سالباً")
          .max(Number.MAX_SAFE_INTEGER),
      }),
    )
    .min(1)
    .max(30),
  reason: acctReason(300),
});
export const transferCreateSchema = z.object({
  from: acctCode,
  to: acctCode,
  amount: z.number().int("المبلغ غير صحيح").positive("المبلغ يجب أن يكون أكبر من صفر").max(Number.MAX_SAFE_INTEGER),
  note: acctReason(300),
});
export const statementQuerySchema = z.object({ date: acctDate.optional() });
/** Which activity is being paid for: decides which drawer comes first. */
export const paymentMethodsQuerySchema = z.object({
  unit: z.enum(["shop", "repair"], { message: "النشاط غير صحيح" }).default("shop"),
  /** Supplier payments may use the main safe; the route ignores this for non-owner sessions. */
  include_main: z
    .enum(["0", "1"])
    .default("0")
    .transform((value) => value === "1"),
});
/** Staff hand-over: drawer -> main safe, one direction only. */
export const drawerDepositSchema = z.object({
  from: z.enum(["shop", "repair"], { message: "الدرج غير صحيح" }),
  amount: z
    .number()
    .int("المبلغ غير صحيح")
    .positive("المبلغ يجب أن يكون أكبر من صفر")
    .max(Number.MAX_SAFE_INTEGER),
  note: acctReason(300),
});

/** The owner may also hand over the service drawer; staff may never choose it. */
export const ownerDrawerDepositSchema = drawerDepositSchema.extend({
  from: z.enum(["shop", "repair", "services"], { message: "الدرج غير صحيح" }),
});

export const repairPriceRequestSchema = z.object({
  new_price: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  reason: repairText(300).min(1),
});
export const repairPriceDecisionSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  channel: z.enum(["phone", "in_person", "message"]),
  note: repairText(300).optional(),
});

// ───────── recurring expenses (owner only) ─────────
const periodKey = z
  .string()
  .regex(/^\d{4}(-\d{2}|-W\d{2})?$/, "الفترة غير صحيحة");
const recurringPeriod = z.enum(["weekly", "monthly", "yearly"], {
  message: "الدورة غير صحيحة",
});
const recurringCore = z.object({
  name: z.string().trim().min(2, "الاسم يجب أن يكون حرفين على الأقل").max(120),
  category_id: z.number().int().positive("اختر تصنيف المصروف"),
  amount: z
    .number()
    .int("المبلغ غير صحيح")
    .min(0, "المبلغ لا يمكن أن يكون سالبًا")
    .max(Number.MAX_SAFE_INTEGER),
  is_variable: z.boolean().default(false),
  period: recurringPeriod,
  due_day: z.number().int("يوم الاستحقاق غير صحيح"),
  due_month: z.number().int().min(1).max(12).nullable().optional(),
  default_account: acctCode.nullable().optional(),
  business_unit: acctUnit.default("shop"),
  remind_days_before: z
    .number()
    .int("عدد أيام التنبيه غير صحيح")
    .min(0)
    .max(30)
    .default(3),
  start_date: acctDate,
});

function checkRecurringDays(
  value: {
    period?: "weekly" | "monthly" | "yearly" | undefined;
    due_day?: number | undefined;
    due_month?: number | null | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  if (value.period === "weekly" && value.due_day !== undefined) {
    if (value.due_day < 0 || value.due_day > 6)
      ctx.addIssue({ code: "custom", path: ["due_day"], message: "يوم الأسبوع من 0 إلى 6" });
    if (value.due_month)
      ctx.addIssue({ code: "custom", path: ["due_month"], message: "الشهر للدورة السنوية فقط" });
  }
  if (
    (value.period === "monthly" || value.period === "yearly") &&
    value.due_day !== undefined &&
    (value.due_day < 1 || value.due_day > 28)
  )
    ctx.addIssue({ code: "custom", path: ["due_day"], message: "يوم الاستحقاق من 1 إلى 28" });
  if (value.period !== "yearly" && value.due_month)
    ctx.addIssue({ code: "custom", path: ["due_month"], message: "الشهر للدورة السنوية فقط" });
  if (value.period === "yearly" && value.due_month === undefined)
    ctx.addIssue({ code: "custom", path: ["due_month"], message: "اختر شهر الاستحقاق" });
}

export const recurringExpenseCreateSchema = recurringCore.superRefine(checkRecurringDays);
export const recurringExpenseUpdateSchema = recurringCore.partial().superRefine(checkRecurringDays);
export const recurringExpensePaySchema = z.object({
  period_key: periodKey,
  amount: z
    .number()
    .int("المبلغ غير صحيح")
    .positive("المبلغ يجب أن يكون أكبر من صفر")
    .max(Number.MAX_SAFE_INTEGER),
  account: acctCode,
});
export const recurringExpenseSkipSchema = z.object({
  period_key: periodKey,
  reason: z.string().trim().min(2, "اكتب سبب التخطي").max(300),
});

// ───────────── Purchase orders (drafts) ─────────────
export const purchaseOrderProductItemSchema = z.object({
  product_id: z.number().int().positive(),
  qty_ordered: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  note: optionalText(300),
});
export const purchaseOrderPhoneItemSchema = z.object({
  device_model_id: z.number().int().positive(),
  description: z.string().trim().min(1, "اسم الموديل مطلوب").max(200),
  qty_ordered: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  note: optionalText(300),
});
export const purchaseOrderCreateSchema = z
  .object({
    request_id: z.string().trim().min(1).max(100).optional(),
    supplier_id: z.number().int().positive(),
    kind: z.enum(["products", "phones"]),
    note: optionalText(1000),
    items: z.array(z.unknown()).min(1).max(200),
    append_to_order_id: z.number().int().positive().optional(),
    create_new: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === "products") {
      for (let i = 0; i < value.items.length; i++) {
        const r = purchaseOrderProductItemSchema.safeParse(value.items[i]);
        if (!r.success) ctx.addIssue({ code: "custom", path: ["items", i], message: "بيانات صنف أمر الشراء غير صحيحة" });
      }
    } else {
      for (let i = 0; i < value.items.length; i++) {
        const r = purchaseOrderPhoneItemSchema.safeParse(value.items[i]);
        if (!r.success) ctx.addIssue({ code: "custom", path: ["items", i], message: "بيانات موديل أمر الشراء غير صحيحة" });
      }
    }
  });
export const purchaseOrderListSchema = paginationSchema.extend({
  search: z.string().trim().max(120).default(""),
  status: z.enum(["open", "converted", "cancelled"]).optional(),
  supplier_id: z.coerce.number().int().positive().optional(),
  kind: z.enum(["products", "phones"]).optional(),
});
export const purchaseOrderUpdateSchema = z.object({
  supplier_id: z.number().int().positive().optional(),
  note: optionalText(1000),
}).refine((v) => v.supplier_id !== undefined || v.note !== undefined, "لا يوجد تغيير");
export const purchaseOrderItemUpdateSchema = z.object({
  qty_ordered: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  note: optionalText(300),
}).refine((v) => v.qty_ordered !== undefined || v.note !== undefined, "لا يوجد تغيير");
export const purchaseOrderAddItemsSchema = z.object({
  items: z.array(z.unknown()).min(1).max(200),
});
export const purchaseOrderConvertItemSchema = z.object({
  order_item_id: z.number().int().positive(),
  qty_received: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  unit_cost: piasters.int().positive().optional(),
  phones: z.array(z.object({
    unit_cost: piasters.int().positive(),
    phone: purchasePhoneItemSchema.shape.phone,
  })).max(200).optional(),
});
export const purchaseOrderConvertExtraProductSchema = z.object({
  product_id: z.number().int().positive(),
  qty_received: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  unit_cost: piasters.int().positive(),
});
export const purchaseOrderConvertExtraPhoneSchema = z.object({
  device_model_id: z.number().int().positive(),
  description: z.string().trim().min(1, "اسم الموديل مطلوب").max(200),
  phones: z.array(z.object({
    unit_cost: piasters.int().positive(),
    phone: purchasePhoneItemSchema.shape.phone,
  })).min(1).max(200),
});
export const purchaseOrderConvertSchema = z.object({
  request_id: z.string().trim().min(1).max(100).optional(),
  invoice_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ الفاتورة غير صحيح"),
  notes: optionalText(1000),
  paid_now: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  payments: paymentsSchema,
  items: z.array(purchaseOrderConvertItemSchema).min(1).max(500),
  close_with_received: z.boolean().optional(),
  extras: z.object({
    product_items: z.array(purchaseOrderConvertExtraProductSchema).max(200).default([]),
    phone_items: z.array(purchaseOrderConvertExtraPhoneSchema).max(200).default([]),
  }).optional(),
});
