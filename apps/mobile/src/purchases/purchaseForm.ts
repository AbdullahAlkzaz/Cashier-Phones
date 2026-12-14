import { cairoDate, computeInvoiceTotals, egpToPiasters, isValidImei } from "@cashier/shared";
import type { UploadFile } from "../lib/api";
import { normalizeCode } from "../sales/scanMatch";

export type PurchaseFormKind = "products" | "phones";
export type PurchaseSource = "supplier" | "individual";
export type PhoneCondition = "new" | "used";

export type SupplierOption = { id: number; name: string };

export type PaymentMethodOption = {
  code: string;
  name: string;
  type: "cash" | "wallet" | "instapay";
  identifier: string | null;
  brand: string | null;
  holder_name: string | null;
  balance?: number;
};

export type ProductOption = {
  id: number;
  name: string;
  barcode?: string | null;
  sku?: string | null;
  sale_price?: number;
};

export type CategoryOption = { id: number; name: string; is_active?: number | boolean };

export type PayRow = { id: string; account: string; amount: number | null };

export interface ProductLine {
  localId: string;
  isNew: boolean;
  product_id?: number;
  product_name?: string;
  name: string;
  type: "accessory" | "spare_part";
  category_id: string;
  sku: string;
  barcode: string;
  qty: string;
  unit_cost: string; // EGP input
  sale_price: string; // EGP input
  min_qty: string;
}

export interface PhoneLine {
  localId: string;
  brand: string;
  model: string;
  storage: string;
  color: string;
  imei: string;
  imei2: string;
  serial: string;
  condition: PhoneCondition;
  condition_notes: string;
  unit_cost: string;
  sale_price: string;
  min_sale_price: string;
  images: UploadFile[];
}

export interface PurchaseFormValues {
  kind: PurchaseFormKind;
  source: PurchaseSource;
  invoice_date: string;
  supplier_id: string;
  new_supplier: boolean;
  new_supplier_name: string;
  new_supplier_phone: string;
  seller_name: string;
  seller_phone: string;
  seller_national_id: string;
  notes: string;
  paid_now: string;
  productLines: ProductLine[];
  phoneLines: PhoneLine[];
}

export type FieldErrors = Record<string, string>;

export function makeIdempotencyKey(): string {
  const c = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (c?.randomUUID) return c.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = Math.floor(Math.random() * 16);
    const v = ch === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function todayCairo(): string {
  return cairoDate();
}

/** Normalize Egyptian phone like desktop: digits only, +20/0020/20 prefixes become leading 0. */
export function normalizeEgPhone(value: string): string {
  const digits = normalizeCode(value).replace(/\D/g, "");
  if (digits.startsWith("0020")) return "0" + digits.slice(4);
  if (digits.startsWith("20") && digits.length === 12) return "0" + digits.slice(2);
  return digits;
}

export function isValidEgyptianNationalId(value: string): boolean {
  return /^[23]\d{13}$/.test(normalizeCode(value).replace(/\D/g, ""));
}

export function emptyProductLine(isNew = false): ProductLine {
  return {
    localId: makeLocalId(),
    isNew,
    name: "",
    type: "accessory",
    category_id: "",
    sku: "",
    barcode: "",
    qty: "1",
    unit_cost: "",
    sale_price: "",
    min_qty: "0",
  };
}

export function emptyPhoneLine(individual: boolean): PhoneLine {
  return {
    localId: makeLocalId(),
    brand: "",
    model: "",
    storage: "",
    color: "",
    imei: "",
    imei2: "",
    serial: "",
    condition: individual ? "used" : "new",
    condition_notes: "",
    unit_cost: "",
    sale_price: "",
    min_sale_price: "",
    images: [],
  };
}

export function initialPurchaseFormValues(): PurchaseFormValues {
  return {
    kind: "products",
    source: "supplier",
    invoice_date: todayCairo(),
    supplier_id: "",
    new_supplier: false,
    new_supplier_name: "",
    new_supplier_phone: "",
    seller_name: "",
    seller_phone: "",
    seller_national_id: "",
    notes: "",
    paid_now: "",
    productLines: [],
    phoneLines: [],
  };
}

export function makeLocalId(): string {
  return `l_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

export function parsePiastersInput(text: string): number | null {
  return egpToPiasters(text);
}

export function parseNonNegativePiastersInput(text: string): number | null {
  const v = egpToPiasters(text);
  if (v === null || v < 0) return null;
  return v;
}

export function normalizeImeiInput(value: string): string {
  return normalizeCode(value).replace(/\D/g, "").slice(0, 15);
}

export function isAllowedImageMime(mime: string | null | undefined, name: string): boolean {
  const m = (mime ?? "").toLowerCase();
  if (m === "image/jpeg" || m === "image/png" || m === "image/webp" || m === "image/jpg") return true;
  const lower = name.toLowerCase().split("?")[0] ?? "";
  return lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".png") || lower.endsWith(".webp");
}

export function lineTotalsForKind(values: PurchaseFormValues): number[] | null {
  if (values.kind === "products") {
    const totals: number[] = [];
    for (const line of values.productLines) {
      const qty = Number(line.qty);
      const cost = parsePiastersInput(line.unit_cost);
      if (!Number.isSafeInteger(qty) || qty <= 0 || cost === null || cost <= 0) return null;
      const lineTotal = qty * cost;
      if (!Number.isSafeInteger(lineTotal)) return null;
      totals.push(lineTotal);
    }
    return totals;
  }
  const totals: number[] = [];
  for (const line of values.phoneLines) {
    const cost = parsePiastersInput(line.unit_cost);
    if (cost === null || cost <= 0) return null;
    totals.push(cost);
  }
  return totals;
}

export function computePurchaseTotals(
  values: PurchaseFormValues,
  taxSettings: { enabled: boolean; rateBp: number } | null,
): { subtotal: number; tax: number; total: number } | null {
  const totals = lineTotalsForKind(values);
  if (!totals || totals.length === 0) return null;
  if (!taxSettings) {
    const subtotal = totals.reduce((a, b) => a + b, 0);
    return { subtotal, tax: 0, total: subtotal };
  }
  try {
    const t = computeInvoiceTotals(totals, 0, { enabled: taxSettings.enabled, rateBp: taxSettings.rateBp });
    return { subtotal: t.subtotal, tax: t.tax, total: t.total };
  } catch {
    return null;
  }
}

export function sumPayRows(rows: PayRow[]): number {
  let sum = 0;
  for (const row of rows) {
    if (typeof row.amount === "number" && row.amount > 0) sum += row.amount;
  }
  return sum;
}

export function hasDuplicatePaymentAccounts(rows: PayRow[]): boolean {
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.account) continue;
    if (seen.has(row.account)) return true;
    seen.add(row.account);
  }
  return false;
}

export function normalizePaymentRowsForSubmit(
  rows: PayRow[],
  paidNow: number,
): { ok: true; rows: Array<{ account: string; amount: number }> } | { ok: false; error: string } {
  if (paidNow <= 0) return { ok: true, rows: [] };
  const meaningful = rows.filter((r) => r.account || r.amount !== null);
  if (meaningful.length === 0) return { ok: false, error: "اختر طريقة الدفع" };
  // Single row with null amount means full paidNow (like sales cash default).
  const normalized =
    meaningful.length === 1 && meaningful[0]!.amount === null
      ? [{ account: meaningful[0]!.account, amount: paidNow }]
      : meaningful.map((r) => ({ account: r.account, amount: r.amount }));
  if (normalized.some((r) => !r.account || typeof r.amount !== "number" || r.amount <= 0)) {
    return { ok: false, error: "أدخل مبلغًا صحيحًا لكل وسيلة دفع" };
  }
  const seen = new Set<string>();
  let sum = 0;
  for (const r of normalized) {
    if (seen.has(r.account)) return { ok: false, error: "وسيلة الدفع مكررة" };
    seen.add(r.account);
    sum += r.amount as number;
  }
  if (sum !== paidNow) return { ok: false, error: "مجموع طرق الدفع يجب أن يساوي المدفوع الآن" };
  return { ok: true, rows: normalized as Array<{ account: string; amount: number }> };
}

export type ProductLineError = Partial<Record<
  | "product_id" | "name" | "type" | "category_id" | "sku" | "barcode"
  | "qty" | "unit_cost" | "sale_price" | "min_qty" | "form",
  string
>>;

export type PhoneLineError = Partial<Record<
  | "brand" | "model" | "storage" | "color" | "imei" | "imei2" | "serial"
  | "condition" | "condition_notes" | "unit_cost" | "sale_price" | "min_sale_price" | "images" | "form",
  string
>>;

export interface PurchaseFormErrors {
  kind?: string;
  source?: string;
  invoice_date?: string;
  supplier_id?: string;
  new_supplier_name?: string;
  new_supplier_phone?: string;
  seller_name?: string;
  seller_phone?: string;
  seller_national_id?: string;
  notes?: string;
  paid_now?: string;
  payments?: string;
  form?: string;
  productLines: ProductLineError[];
  phoneLines: PhoneLineError[];
}

export interface ParsedProductItemExisting {
  kind: "existing";
  product_id: number;
  qty: number;
  unit_cost: number;
}
export interface ParsedProductItemNew {
  kind: "new";
  name: string;
  type: "accessory" | "spare_part";
  category_id?: number;
  sku?: string;
  barcode?: string | null;
  qty: number;
  unit_cost: number;
  sale_price: number;
  min_qty: number;
}
export type ParsedProductItem = ParsedProductItemExisting | ParsedProductItemNew;

export interface ParsedPhoneItem {
  brand: string;
  model: string;
  storage?: string;
  color?: string;
  imei: string;
  imei2?: string;
  serial?: string;
  condition: PhoneCondition;
  condition_notes?: string;
  unit_cost: number;
  sale_price: number;
  min_sale_price: number;
}

export interface PurchaseFormParsed {
  kind: PurchaseFormKind;
  source: PurchaseSource;
  invoice_date: string;
  supplier_id?: number;
  new_supplier?: { name: string; phone?: string };
  seller?: { name: string; phone: string; national_id: string };
  notes?: string;
  total: number;
  paid_now: number;
  productItems: ParsedProductItem[];
  phoneItems: ParsedPhoneItem[];
}

function emptyErrors(values: PurchaseFormValues): PurchaseFormErrors {
  return {
    productLines: values.productLines.map(() => ({})),
    phoneLines: values.phoneLines.map(() => ({})),
  };
}

export function hasPurchaseFormErrors(errors: PurchaseFormErrors): boolean {
  if (
    errors.kind || errors.source || errors.invoice_date || errors.supplier_id ||
    errors.new_supplier_name || errors.new_supplier_phone ||
    errors.seller_name || errors.seller_phone || errors.seller_national_id ||
    errors.notes || errors.paid_now || errors.payments || errors.form
  ) return true;
  if (errors.productLines.some((l) => Object.keys(l).length > 0)) return true;
  if (errors.phoneLines.some((l) => Object.keys(l).length > 0)) return true;
  return false;
}

export function validatePurchaseForm(
  values: PurchaseFormValues,
  options: {
    taxSettings: { enabled: boolean; rateBp: number } | null;
    suppliersAvailable: boolean;
    paymentMethodsAvailable: boolean;
    isOwner: boolean;
    paymentRows: PayRow[];
    categories: CategoryOption[];
  },
): { errors: PurchaseFormErrors; parsed?: PurchaseFormParsed } {
  const errors = emptyErrors(values);
  const date = values.invoice_date.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    errors.invoice_date = "التاريخ غير صحيح (YYYY-MM-DD)";
  }

  const notes = values.notes.trim();
  if (notes.length > 1000) errors.notes = "الملاحظات طويلة جدًا";

  const isIndividual = values.source === "individual";
  const kind: PurchaseFormKind = isIndividual ? "phones" : values.kind;

  if (isIndividual) {
    const name = values.seller_name.trim();
    if (name.length < 2) errors.seller_name = "اسم البائع مطلوب (حرفان على الأقل)";
    else if (name.length > 120) errors.seller_name = "اسم البائع أطول من 120 حرف";

    const phone = normalizeEgPhone(values.seller_phone);
    if (phone.length < 7 || phone.length > 20) {
      errors.seller_phone = "رقم تليفون البائع غير صحيح";
    }

    const nid = normalizeCode(values.seller_national_id).replace(/\D/g, "");
    if (!isValidEgyptianNationalId(nid)) {
      errors.seller_national_id = "الرقم القومي غير صحيح (14 رقم ويبدأ بـ 2 أو 3)";
    }
  } else {
    if (values.new_supplier || !options.suppliersAvailable) {
      const name = values.new_supplier_name.trim();
      if (!name) errors.new_supplier_name = "اسم المورد مطلوب";
      else if (name.length > 120) errors.new_supplier_name = "اسم المورد أطول من 120 حرف";
      const phone = values.new_supplier_phone.trim();
      if (phone && normalizeEgPhone(phone).length < 7) {
        errors.new_supplier_phone = "رقم تليفون المورد غير صحيح";
      }
    } else {
      const supplierId = Number(values.supplier_id);
      if (!Number.isInteger(supplierId) || supplierId <= 0) {
        errors.supplier_id = "اختر المورد";
      }
    }
  }

  const productItems: ParsedProductItem[] = [];
  const phoneItems: ParsedPhoneItem[] = [];

  if (kind === "products") {
    if (values.productLines.length === 0) errors.form = "أضف صنفًا واحدًا على الأقل";
    const seenProductIds = new Map<number, number>(); // product_id -> index
    const seenNewBarcodes = new Map<string, number>();
    values.productLines.forEach((line, index) => {
      const le = errors.productLines[index] ?? {};
      errors.productLines[index] = le;
      const qty = Number(line.qty);
      if (!Number.isSafeInteger(qty) || qty <= 0) le.qty = "الكمية يجب أن تكون رقمًا صحيحًا أكبر من صفر";
      const cost = parsePiastersInput(line.unit_cost);
      if (cost === null) le.unit_cost = "أدخل سعر الشراء بصورة صحيحة";
      else if (cost <= 0) le.unit_cost = "سعر الشراء يجب أن يكون أكبر من صفر";

      if (line.isNew) {
        const name = line.name.trim();
        if (!name) le.name = "اسم المنتج مطلوب";
        else if (name.length > 200) le.name = "اسم المنتج أطول من 200 حرف";
        if (line.type !== "accessory" && line.type !== "spare_part") le.type = "نوع المنتج غير صحيح";
        const sale = parsePiastersInput(line.sale_price || "0");
        if (sale === null) le.sale_price = "سعر البيع غير صحيح";
        else if (sale < 0) le.sale_price = "سعر البيع غير صحيح";
        const minQtyRaw = line.min_qty.trim();
        const minQty = minQtyRaw === "" ? 0 : Number(minQtyRaw);
        if (!Number.isSafeInteger(minQty) || minQty < 0) le.min_qty = "الحد الأدنى غير صحيح";
        const sku = line.sku.trim();
        if (sku.length > 80) le.sku = "SKU أطول من 80 حرف";
        const barcode = line.barcode.trim();
        if (barcode.length > 80) le.barcode = "الباركود أطول من 80 حرف";
        if (barcode) {
          const prev = seenNewBarcodes.get(barcode);
          if (prev !== undefined) {
            le.barcode = "الباركود مكرر في نفس الفاتورة";
            const prevErr = errors.productLines[prev];
            if (prevErr && !prevErr.barcode) prevErr.barcode = "الباركود مكرر في نفس الفاتورة";
          } else {
            seenNewBarcodes.set(barcode, index);
          }
        }
        const categoryId = line.category_id.trim() ? Number(line.category_id) : undefined;
        if (categoryId !== undefined && (!Number.isInteger(categoryId) || categoryId <= 0)) {
          le.category_id = "التصنيف غير صحيح";
        }
        if (Object.keys(le).length === 0) {
          productItems.push({
            kind: "new",
            name,
            type: line.type,
            ...(categoryId ? { category_id: categoryId } : {}),
            ...(sku ? { sku } : {}),
            ...(barcode ? { barcode } : { barcode: null }),
            qty,
            unit_cost: cost ?? 0,
            sale_price: sale ?? 0,
            min_qty: minQty,
          });
        }
      } else {
        const productId = Number(line.product_id);
        if (!Number.isInteger(productId) || productId <= 0) le.product_id = "اختر المنتج";
        else {
          const prev = seenProductIds.get(productId);
          if (prev !== undefined) {
            le.product_id = "المنتج مكرر في الفاتورة (ارفع الكمية بدل التكرار)";
          } else {
            seenProductIds.set(productId, index);
          }
        }
        if (Object.keys(le).length === 0) {
          productItems.push({ kind: "existing", product_id: productId, qty, unit_cost: cost ?? 0 });
        }
      }
    });
  } else {
    if (values.phoneLines.length === 0) errors.form = "أضف هاتفًا واحدًا على الأقل";
    const seenImeis = new Map<string, { index: number; field: "imei" | "imei2" }>();
    values.phoneLines.forEach((line, index) => {
      const le = errors.phoneLines[index] ?? {};
      errors.phoneLines[index] = le;
      const brand = line.brand.trim();
      const model = line.model.trim();
      if (!brand) le.brand = "العلامة مطلوبة";
      else if (brand.length > 80) le.brand = "العلامة أطول من 80 حرف";
      if (!model) le.model = "الموديل مطلوب";
      else if (model.length > 120) le.model = "الموديل أطول من 120 حرف";
      const storage = line.storage.trim();
      if (storage.length > 40) le.storage = "السعة أطول من 40 حرف";
      const color = line.color.trim();
      if (color.length > 40) le.color = "اللون أطول من 40 حرف";
      const serial = line.serial.trim();
      if (serial.length > 60) le.serial = "السيريال أطول من 60 حرف";

      const imei = normalizeImeiInput(line.imei);
      if (!imei) le.imei = "IMEI1 مطلوب";
      else if (!isValidImei(imei)) le.imei = "رقم IMEI غير صحيح (14 أو 15 رقم)";
      else {
        const prev = seenImeis.get(imei);
        if (prev) {
          le.imei = "رقم IMEI مكرر في الفاتورة";
        } else {
          seenImeis.set(imei, { index, field: "imei" });
        }
      }

      const rawImei2 = normalizeImeiInput(line.imei2);
      let imei2: string | undefined;
      if (rawImei2) {
        if (rawImei2 === imei) le.imei2 = "IMEI2 لازم يختلف عن IMEI1";
        else if (!isValidImei(rawImei2)) le.imei2 = "رقم IMEI2 غير صحيح (14 أو 15 رقم)";
        else {
          const prev = seenImeis.get(rawImei2);
          if (prev) le.imei2 = "رقم IMEI مكرر في الفاتورة";
          else {
            seenImeis.set(rawImei2, { index, field: "imei2" });
            imei2 = rawImei2;
          }
        }
      }

      const cost = parsePiastersInput(line.unit_cost);
      if (cost === null) le.unit_cost = "أدخل سعر الشراء بصورة صحيحة";
      else if (cost <= 0) le.unit_cost = "سعر الشراء يجب أن يكون أكبر من صفر";

      const sale = parsePiastersInput(line.sale_price || "0");
      if (sale === null) le.sale_price = "سعر البيع غير صحيح";
      else if (sale < 0) le.sale_price = "سعر البيع غير صحيح";

      const condition: PhoneCondition = isIndividual ? "used" : (line.condition === "used" ? "used" : "new");
      let conditionNotes: string | undefined;
      let minSalePrice = 0;
      if (condition === "used") {
        const notesVal = line.condition_notes.trim();
        if (!notesVal) le.condition_notes = "ملاحظات الحالة مطلوبة للهاتف المستعمل";
        else if (notesVal.length > 500) le.condition_notes = "ملاحظات الحالة أطول من 500 حرف";
        else conditionNotes = notesVal;

        const minSale = parsePiastersInput(line.min_sale_price);
        if (minSale === null) le.min_sale_price = "أدخل الحد الأدنى للبيع بصورة صحيحة";
        else if (minSale <= 0) le.min_sale_price = "الحد الأدنى للبيع يجب أن يكون أكبر من صفر";
        else {
          minSalePrice = minSale;
          if (sale !== null && sale >= 0 && minSale > sale) {
            le.min_sale_price = "الحد الأدنى للبيع لازم يكون ≤ سعر البيع";
          }
        }
      } else {
        minSalePrice = 0;
      }

      if (line.images.length > 5) le.images = "الحد الأقصى 5 صور للهاتف";
      for (const img of line.images) {
        if (!isAllowedImageMime(img.type, img.name)) {
          le.images = "اختر صور JPG أو PNG أو WebP";
          break;
        }
      }

      if (Object.keys(le).length === 0) {
        phoneItems.push({
          brand,
          model,
          ...(storage ? { storage } : {}),
          ...(color ? { color } : {}),
          imei,
          ...(imei2 ? { imei2 } : {}),
          ...(serial ? { serial } : {}),
          condition,
          ...(conditionNotes ? { condition_notes: conditionNotes } : {}),
          unit_cost: cost ?? 0,
          sale_price: sale ?? 0,
          min_sale_price: condition === "used" ? minSalePrice : 0,
        });
      }
    });
  }

  const totals = computePurchaseTotals(
    { ...values, kind },
    options.taxSettings,
  );
  if (!totals) {
    if (!errors.form) errors.form = "أكمل أصناف الفاتورة أولًا";
  }

  const total = totals?.total ?? 0;
  let paidNow = total;
  if (isIndividual) {
    paidNow = total;
  } else {
    const paidParsed = parseNonNegativePiastersInput(values.paid_now.trim() === "" ? String(total / 100) : values.paid_now);
    // When empty, default to total. When user typed, parse.
    if (values.paid_now.trim() === "") {
      paidNow = total;
    } else {
      if (paidParsed === null) errors.paid_now = "المبلغ المدفوع الآن غير صحيح";
      else if (paidParsed > total) errors.paid_now = "المدفوع الآن لا يمكن أن يكون أكبر من إجمالي الفاتورة";
      else paidNow = paidParsed;
    }
  }

  // Credit purchase (remaining > 0) requires a named supplier.
  if (!isIndividual && totals && paidNow < total) {
    if (values.new_supplier || !options.suppliersAvailable) {
      if (!values.new_supplier_name.trim()) {
        errors.new_supplier_name = "لازم تحدد المورد أو تضيف مورد جديد عشان الباقي يتسجل دين عليه";
      }
    } else {
      const supplierId = Number(values.supplier_id);
      if (!Number.isInteger(supplierId) || supplierId <= 0) {
        errors.supplier_id = "لازم تحدد المورد عشان الباقي يتسجل دين عليه";
      }
    }
  }

  // Payments validation (only when methods available and there is a paid amount)
  let payments: Array<{ account: string; amount: number }> | undefined;
  if (!errors.paid_now && paidNow > 0 && options.paymentMethodsAvailable) {
    const payResult = normalizePaymentRowsForSubmit(options.paymentRows, paidNow);
    if (!payResult.ok) {
      errors.payments = payResult.error;
    } else {
      payments = payResult.rows.length > 0 ? payResult.rows : undefined;
    }
  } else if (!errors.paid_now && paidNow > 0 && !options.paymentMethodsAvailable) {
    // Fact 11: if payment methods failed to load, send paid_now without payments (server defaults to drawer).
    payments = undefined;
  } else {
    payments = undefined;
  }

  if (hasPurchaseFormErrors(errors) || !totals) {
    return { errors };
  }

  const parsed: PurchaseFormParsed = {
    kind,
    source: values.source,
    invoice_date: date,
    ...(notes ? { notes } : {}),
    total,
    paid_now: paidNow,
    productItems,
    phoneItems,
  };

  if (isIndividual) {
    parsed.seller = {
      name: values.seller_name.trim(),
      phone: normalizeEgPhone(values.seller_phone),
      national_id: normalizeCode(values.seller_national_id).replace(/\D/g, ""),
    };
  } else if (values.new_supplier || !options.suppliersAvailable) {
    const phone = values.new_supplier_phone.trim();
    parsed.new_supplier = {
      name: values.new_supplier_name.trim(),
      ...(phone ? { phone: normalizeEgPhone(phone) } : {}),
    };
  } else {
    parsed.supplier_id = Number(values.supplier_id);
  }

  // Attach payments to parsed for builder convenience via return? We'll build payload separately.
  void payments;
  return { errors, parsed };
}

export interface PurchasePaymentBuildResult {
  ok: true;
  payments: Array<{ account: string; amount: number }> | undefined;
}
export interface PurchasePaymentBuildError {
  ok: false;
  error: string;
}

export function buildPurchasePayments(params: {
  paidNow: number;
  methodsAvailable: boolean;
  rows: PayRow[];
}): PurchasePaymentBuildResult | PurchasePaymentBuildError {
  const { paidNow, methodsAvailable, rows } = params;
  if (paidNow <= 0) return { ok: true, payments: undefined };
  if (!methodsAvailable) {
    // Fact 11: send paid_now without payments; server defaults to drawer.
    return { ok: true, payments: undefined };
  }
  const res = normalizePaymentRowsForSubmit(rows, paidNow);
  if (!res.ok) return res;
  return { ok: true, payments: res.rows.length > 0 ? res.rows : undefined };
}

export interface BuildPurchasePayloadInput {
  requestId: string;
  values: PurchaseFormValues;
  parsed: PurchaseFormParsed;
  payments: Array<{ account: string; amount: number }> | undefined;
}

export function buildPurchasePayload(input: BuildPurchasePayloadInput): Record<string, unknown> {
  const { requestId, values, parsed, payments } = input;
  const isIndividual = parsed.source === "individual";
  const body: Record<string, unknown> = {
    request_id: requestId,
    kind: parsed.kind,
    invoice_date: parsed.invoice_date,
    items:
      parsed.kind === "products"
        ? parsed.productItems.map((item) => {
            if (item.kind === "existing") {
              return { product_id: item.product_id, qty: item.qty, unit_cost: item.unit_cost };
            }
            return {
              new_product: {
                name: item.name,
                type: item.type,
                ...(item.category_id ? { category_id: item.category_id } : {}),
                ...(item.sku ? { sku: item.sku } : {}),
                barcode: item.barcode ?? null,
                sale_price: item.sale_price,
                min_qty: item.min_qty,
              },
              qty: item.qty,
              unit_cost: item.unit_cost,
            };
          })
        : parsed.phoneItems.map((item) => ({
            phone: {
              brand: item.brand,
              model: item.model,
              ...(item.storage ? { storage: item.storage } : {}),
              ...(item.color ? { color: item.color } : {}),
              imei: item.imei,
              ...(item.imei2 ? { imei2: item.imei2 } : {}),
              ...(item.serial ? { serial: item.serial } : {}),
              condition: item.condition,
              ...(item.condition_notes ? { condition_notes: item.condition_notes } : {}),
              min_sale_price: item.min_sale_price,
              sale_price: item.sale_price,
            },
            qty: 1,
            unit_cost: item.unit_cost,
          })),
    paid_now: parsed.paid_now,
  };

  if (parsed.notes) body.notes = parsed.notes;

  if (isIndividual) {
    body.seller = parsed.seller;
    // individual: no supplier_id, no new_supplier
  } else if (parsed.new_supplier) {
    body.new_supplier = parsed.new_supplier;
  } else if (parsed.supplier_id) {
    body.supplier_id = parsed.supplier_id;
  }

  if (payments && payments.length > 0) {
    body.payments = payments;
  }

  // Keep values referenced for lint? no.
  void values;
  return body;
}

export function expectedSaveShape(
  payload: Record<string, unknown>,
): { total: number | null; itemCount: number } {
  const items = Array.isArray(payload.items) ? payload.items : [];
  // We don't know total from payload (server computes). Caller should pass expected total separately.
  return { total: null, itemCount: items.length };
}

export function compareSavedPurchase(
  saved: { total?: number; items?: unknown[] },
  expected: { total: number; itemCount: number },
): { mismatch: boolean; message: string | null } {
  const savedTotal = typeof saved.total === "number" ? saved.total : null;
  const savedCount = Array.isArray(saved.items) ? saved.items.length : null;
  const totalDiff = savedTotal !== null ? Math.abs(savedTotal - expected.total) : 0;
  // Allow 1 piaster rounding difference (server is source of truth); larger diff is suspicious.
  const totalMismatch = savedTotal !== null && totalDiff > 1;
  const countMismatch = savedCount !== null && savedCount !== expected.itemCount;
  if (totalMismatch || countMismatch) {
    return {
      mismatch: true,
      message: "الفاتورة اتحفظت من المحاولة السابقة بقيم مختلفة، راجعها",
    };
  }
  return { mismatch: false, message: null };
}

export function isDuplicatePurchaseRequestError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; status?: number };
  return e.code === "DUPLICATE_PURCHASE_REQUEST" || (e.status === 409 && e.code === "DUPLICATE_PURCHASE_REQUEST");
}

export function shouldShowDrawerLowWarning(errOrResult: unknown): string | null {
  if (!errOrResult || typeof errOrResult !== "object") return null;
  const r = errOrResult as { warning?: { code?: string; message_ar?: string } | null };
  const code = r.warning?.code;
  if (code === "DRAWER_LOW" || code === "SAFE_LOW" || code === "WALLET_LOW") {
    return r.warning?.message_ar ?? "تنبيه: الرصيد منخفض.";
  }
  return null;
}

// ---------------------------
// Phase 3: edit / return / attachments helpers (pure)
// ---------------------------

export interface PurchaseEditInput {
  isIndividual: boolean;
  originalSupplierId: number | null;
  originalNotes: string | null;
  supplierId: number | null;
  notes: string;
  reason: string;
}

export type PurchaseEditBuildResult =
  | { ok: true; body: { supplier_id?: number; notes?: string; reason: string }; changed: Array<"supplier_id" | "notes"> }
  | { ok: false; error: string; field?: "supplier_id" | "notes" | "reason" | "form" };

export function buildPurchaseEditPatch(input: PurchaseEditInput): PurchaseEditBuildResult {
  const reason = input.reason.trim();
  if (reason.length < 3) {
    return { ok: false, error: "سبب التعديل مطلوب (3 أحرف على الأقل)", field: "reason" };
  }
  if (reason.length > 300) {
    return { ok: false, error: "سبب التعديل أطول من اللازم", field: "reason" };
  }

  const body: { supplier_id?: number; notes?: string; reason: string } = { reason };
  const changed: Array<"supplier_id" | "notes"> = [];

  if (!input.isIndividual) {
    const nextSupplier = typeof input.supplierId === "number" && Number.isInteger(input.supplierId) && input.supplierId > 0
      ? input.supplierId
      : null;
    const origSupplier = typeof input.originalSupplierId === "number" && input.originalSupplierId > 0
      ? input.originalSupplierId
      : null;
    if (nextSupplier !== null && nextSupplier !== origSupplier) {
      body.supplier_id = nextSupplier;
      changed.push("supplier_id");
    }
  }

  const originalNotes = (input.originalNotes ?? "").trim();
  const nextNotes = input.notes.trim();
  // Server optionalText turns "" into undefined, so notes cannot be cleared.
  // Only send notes when user set a non-empty value different from original.
  if (nextNotes && nextNotes !== originalNotes) {
    if (nextNotes.length > 1000) {
      return { ok: false, error: "الملاحظات أطول من اللازم", field: "notes" };
    }
    body.notes = nextNotes;
    changed.push("notes");
  }

  if (changed.length === 0) {
    // Includes the case where user only cleared notes (cannot be cleared).
    return { ok: false, error: "لا يوجد تغيير", field: "form" };
  }

  return { ok: true, body, changed };
}

export interface ReturnableLineLike {
  id: number;
  product_name: string | null;
  phone_brand: string | null;
  phone_model: string | null;
  imei: string | null;
  qty: number;
  unit_cost: number;
  returnable_qty: number;
  phone_status?: string | null;
  phone_id?: number | null;
}

export interface PurchaseReturnDraftLine {
  purchase_item_id: number;
  qty: number;
}

export type PurchaseReturnBuildResult =
  | { ok: true; body: { purchase_invoice_id: number; return_date: string; reason?: string; items: PurchaseReturnDraftLine[]; request_id: string } }
  | { ok: false; error: string; field?: string };

export function buildPurchaseReturnBody(input: {
  purchaseInvoiceId: number;
  returnDate: string;
  reason: string;
  requestId: string;
  lines: ReturnableLineLike[];
  quantities: Record<number, number>;
}): PurchaseReturnBuildResult {
  const requestId = input.requestId.trim();
  if (!requestId) return { ok: false, error: "معرّف الطلب مفقود", field: "form" };

  const returnDate = input.returnDate.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(returnDate)) {
    return { ok: false, error: "تاريخ المرتجع غير صحيح", field: "return_date" };
  }

  const reason = input.reason.trim();
  if (reason.length > 300) {
    return { ok: false, error: "السبب أطول من اللازم", field: "reason" };
  }

  const seen = new Set<number>();
  const items: PurchaseReturnDraftLine[] = [];
  for (const line of input.lines) {
    const raw = input.quantities[line.id] ?? 0;
    const qty = Math.floor(raw);
    if (!Number.isFinite(raw) || qty <= 0) continue;
    if (seen.has(line.id)) {
      return { ok: false, error: "لا يمكن تكرار نفس الصنف في المرتجع", field: `item.${line.id}` };
    }
    seen.add(line.id);
    const max = Math.max(0, Math.floor(line.returnable_qty));
    if (qty > max) {
      return { ok: false, error: "الكمية أكبر من المتاح للإرجاع", field: `item.${line.id}` };
    }
    items.push({ purchase_item_id: line.id, qty });
  }

  if (items.length === 0) {
    return { ok: false, error: "اختار صنفًا واحدًا على الأقل للإرجاع", field: "form" };
  }

  return {
    ok: true,
    body: {
      purchase_invoice_id: input.purchaseInvoiceId,
      return_date: returnDate,
      ...(reason ? { reason } : {}),
      items,
      request_id: requestId,
    },
  };
}

export function returnableLineLabel(line: Pick<ReturnableLineLike, "product_name" | "phone_brand" | "phone_model" | "imei">): string {
  const name = [line.phone_brand, line.phone_model].filter((v) => typeof v === "string" && v.trim()).join(" ").trim()
    || (line.product_name ?? "").trim()
    || "صنف";
  return name;
}

export function returnableUnavailableReason(line: Pick<ReturnableLineLike, "returnable_qty" | "phone_status" | "phone_id">): string | null {
  if (line.returnable_qty > 0) return null;
  if (line.phone_id && line.phone_status && line.phone_status !== "in_stock") {
    return "الهاتف مش في المخزون";
  }
  return "الكمية اتباعت";
}

export function validateAttachmentDeleteReason(reason: string): string | null {
  const r = reason.trim();
  if (r.length < 3) return "سبب الحذف مطلوب (3 أحرف على الأقل)";
  if (r.length > 300) return "سبب الحذف أطول من اللازم";
  return null;
}

export function mergePhoneImagesByImei(
  savedItems: Array<{ phone_id?: number | null; imei?: string | null }>,
  phoneLines: PhoneLine[],
): Array<{ phoneId: number; imei: string; images: UploadFile[] }> {
  const byImei = new Map<string, UploadFile[]>();
  for (const line of phoneLines) {
    const imei = normalizeImeiInput(line.imei);
    if (imei && line.images.length > 0) byImei.set(imei, line.images);
  }
  const out: Array<{ phoneId: number; imei: string; images: UploadFile[] }> = [];
  for (const item of savedItems) {
    const phoneId = typeof item.phone_id === "number" ? item.phone_id : null;
    const imei = typeof item.imei === "string" ? normalizeImeiInput(item.imei) : "";
    if (!phoneId || !imei) continue;
    const images = byImei.get(imei);
    if (images && images.length > 0) out.push({ phoneId, imei, images });
  }
  return out;
}

export function sellerLookupShouldApply(
  currentName: string,
  currentNationalId: string,
): boolean {
  return currentName.trim() === "" && currentNationalId.trim() === "";
}

export function normalizeSellerPhoneInput(value: string): string {
  return normalizeCode(value).replace(/\D/g, "").slice(0, 20);
}

export type PreparePurchaseResult =
  | { ok: true; parsed: PurchaseFormParsed; payments: Array<{ account: string; amount: number }> | undefined; payload: Record<string, unknown>; expected: { total: number; itemCount: number } }
  | { ok: false; errors: PurchaseFormErrors };

export function preparePurchaseSubmit(input: {
  requestId: string;
  values: PurchaseFormValues;
  taxSettings: { enabled: boolean; rateBp: number } | null;
  suppliersAvailable: boolean;
  paymentMethodsAvailable: boolean;
  isOwner: boolean;
  paymentRows: PayRow[];
  categories: CategoryOption[];
}): PreparePurchaseResult {
  const { errors, parsed } = validatePurchaseForm(input.values, {
    taxSettings: input.taxSettings,
    suppliersAvailable: input.suppliersAvailable,
    paymentMethodsAvailable: input.paymentMethodsAvailable,
    isOwner: input.isOwner,
    paymentRows: input.paymentRows,
    categories: input.categories,
  });
  if (!parsed || hasPurchaseFormErrors(errors)) {
    // Ensure form-level error exists if lines have errors but no form error.
    if (!errors.form && hasPurchaseFormErrors(errors)) {
      // leave as is; screen will show "راجع الحقول..."
    }
    return { ok: false, errors };
  }
  const pay = buildPurchasePayments({
    paidNow: parsed.paid_now,
    methodsAvailable: input.paymentMethodsAvailable,
    rows: input.paymentRows,
  });
  if (!pay.ok) {
    return { ok: false, errors: { ...errors, payments: pay.error } };
  }
  const payload = buildPurchasePayload({
    requestId: input.requestId,
    values: input.values,
    parsed,
    payments: pay.payments,
  });
  return {
    ok: true,
    parsed,
    payments: pay.payments,
    payload,
    expected: { total: parsed.total, itemCount: parsed.kind === "products" ? parsed.productItems.length : parsed.phoneItems.length },
  };
}

export function mapServerFieldErrors(
  fields: Array<{ path: string; message_ar: string }> | undefined,
): FieldErrors {
  const out: FieldErrors = {};
  for (const field of fields ?? []) {
    const path = field.path;
    const msg = field.message_ar;
    if (!path) continue;
    // items.N.phone.imei / items.N.phone.minSalePrice / items.N.qty / items.N.unit_cost etc.
    const itemMatch = path.match(/^items\.(\d+)\.(.*)$/);
    if (itemMatch) {
      const index = itemMatch[1];
      const rest = itemMatch[2] ?? "";
      if (rest === "phone.imei" || rest === "imei") out[`phoneLines.${index}.imei`] = msg;
      else if (rest === "phone.imei2" || rest === "imei2") out[`phoneLines.${index}.imei2`] = msg;
      else if (rest === "phone.min_sale_price" || rest === "min_sale_price") out[`phoneLines.${index}.min_sale_price`] = msg;
      else if (rest === "phone.condition_notes" || rest === "condition_notes") out[`phoneLines.${index}.condition_notes`] = msg;
      else if (rest === "phone.brand" || rest === "brand") out[`phoneLines.${index}.brand`] = msg;
      else if (rest === "phone.model" || rest === "model") out[`phoneLines.${index}.model`] = msg;
      else if (rest === "phone.sale_price" || rest === "sale_price") out[`phoneLines.${index}.sale_price`] = msg;
      else if (rest === "phone.unit_cost" || rest === "unit_cost" || rest === "cost_price") out[`phoneLines.${index}.unit_cost`] = msg;
      else if (rest === "qty") out[`productLines.${index}.qty`] = msg;
      else if (rest === "unit_cost") out[`productLines.${index}.unit_cost`] = msg;
      else if (rest === "new_product.name") out[`productLines.${index}.name`] = msg;
      else if (rest === "new_product.sale_price") out[`productLines.${index}.sale_price`] = msg;
      else if (rest === "new_product.barcode") out[`productLines.${index}.barcode`] = msg;
      else if (rest === "new_product.sku") out[`productLines.${index}.sku`] = msg;
      else out[`items.${index}`] = msg;
      continue;
    }
    if (path === "supplier_id") out.supplier_id = msg;
    else if (path === "new_supplier.name") out.new_supplier_name = msg;
    else if (path === "new_supplier.phone") out.new_supplier_phone = msg;
    else if (path === "seller.name") out.seller_name = msg;
    else if (path === "seller.phone") out.seller_phone = msg;
    else if (path === "seller.national_id") out.seller_national_id = msg;
    else if (path === "invoice_date") out.invoice_date = msg;
    else if (path === "notes") out.notes = msg;
    else if (path === "paid_now") out.paid_now = msg;
    else if (path === "payments") out.payments = msg;
    else out[path] = msg;
  }
  return out;
}

export type PurchaseErrorStep = "items" | "checkout";
export interface PurchaseErrorIssue {
  key: string;
  message: string;
  step: PurchaseErrorStep;
  field:
    | "supplier_id"
    | "new_supplier_name"
    | "new_supplier_phone"
    | "seller_name"
    | "seller_phone"
    | "seller_national_id"
    | "invoice_date"
    | "notes"
    | "paid_now"
    | "payments"
    | "form"
    | "product_line"
    | "phone_line";
  lineIndex?: number;
}

function pushIssue(issues: PurchaseErrorIssue[], issue: PurchaseErrorIssue): void {
  if (!issue.message) return;
  if (issues.some((i) => i.key === issue.key && i.message === issue.message)) return;
  issues.push(issue);
}

export function collectPurchaseErrors(errors: PurchaseFormErrors): PurchaseErrorIssue[] {
  const issues: PurchaseErrorIssue[] = [];
  if (errors.supplier_id) pushIssue(issues, { key: "supplier_id", message: errors.supplier_id, step: "items", field: "supplier_id" });
  if (errors.new_supplier_name) pushIssue(issues, { key: "new_supplier_name", message: errors.new_supplier_name, step: "items", field: "new_supplier_name" });
  if (errors.new_supplier_phone) pushIssue(issues, { key: "new_supplier_phone", message: errors.new_supplier_phone, step: "items", field: "new_supplier_phone" });
  if (errors.seller_name) pushIssue(issues, { key: "seller_name", message: errors.seller_name, step: "items", field: "seller_name" });
  if (errors.seller_phone) pushIssue(issues, { key: "seller_phone", message: errors.seller_phone, step: "items", field: "seller_phone" });
  if (errors.seller_national_id) pushIssue(issues, { key: "seller_national_id", message: errors.seller_national_id, step: "items", field: "seller_national_id" });
  if (errors.invoice_date) pushIssue(issues, { key: "invoice_date", message: errors.invoice_date, step: "items", field: "invoice_date" });

  errors.productLines.forEach((line, index) => {
    const n = index + 1;
    if (line.product_id) pushIssue(issues, { key: `product.${index}.product_id`, message: `الصنف رقم ${n}: ${line.product_id}`, step: "items", field: "product_line", lineIndex: index });
    if (line.name) pushIssue(issues, { key: `product.${index}.name`, message: `الصنف رقم ${n}: ${line.name}`, step: "items", field: "product_line", lineIndex: index });
    if (line.qty) pushIssue(issues, { key: `product.${index}.qty`, message: `الصنف رقم ${n}: ${line.qty}`, step: "items", field: "product_line", lineIndex: index });
    if (line.unit_cost) pushIssue(issues, { key: `product.${index}.unit_cost`, message: `الصنف رقم ${n}: ${line.unit_cost}`, step: "items", field: "product_line", lineIndex: index });
    if (line.sale_price) pushIssue(issues, { key: `product.${index}.sale_price`, message: `الصنف رقم ${n}: ${line.sale_price}`, step: "items", field: "product_line", lineIndex: index });
    if (line.barcode) pushIssue(issues, { key: `product.${index}.barcode`, message: `الصنف رقم ${n}: ${line.barcode}`, step: "items", field: "product_line", lineIndex: index });
    if (line.sku) pushIssue(issues, { key: `product.${index}.sku`, message: `الصنف رقم ${n}: ${line.sku}`, step: "items", field: "product_line", lineIndex: index });
    if (line.min_qty) pushIssue(issues, { key: `product.${index}.min_qty`, message: `الصنف رقم ${n}: ${line.min_qty}`, step: "items", field: "product_line", lineIndex: index });
    if (line.form) pushIssue(issues, { key: `product.${index}.form`, message: `الصنف رقم ${n}: ${line.form}`, step: "items", field: "product_line", lineIndex: index });
  });

  errors.phoneLines.forEach((line, index) => {
    const n = index + 1;
    if (line.brand) pushIssue(issues, { key: `phone.${index}.brand`, message: `الهاتف رقم ${n}: ${line.brand}`, step: "items", field: "phone_line", lineIndex: index });
    if (line.model) pushIssue(issues, { key: `phone.${index}.model`, message: `الهاتف رقم ${n}: ${line.model}`, step: "items", field: "phone_line", lineIndex: index });
    if (line.imei) pushIssue(issues, { key: `phone.${index}.imei`, message: `الهاتف رقم ${n}: ${line.imei}`, step: "items", field: "phone_line", lineIndex: index });
    if (line.imei2) pushIssue(issues, { key: `phone.${index}.imei2`, message: `الهاتف رقم ${n}: ${line.imei2}`, step: "items", field: "phone_line", lineIndex: index });
    if (line.unit_cost) pushIssue(issues, { key: `phone.${index}.unit_cost`, message: `الهاتف رقم ${n}: ${line.unit_cost}`, step: "items", field: "phone_line", lineIndex: index });
    if (line.sale_price) pushIssue(issues, { key: `phone.${index}.sale_price`, message: `الهاتف رقم ${n}: ${line.sale_price}`, step: "items", field: "phone_line", lineIndex: index });
    if (line.min_sale_price) pushIssue(issues, { key: `phone.${index}.min_sale_price`, message: `الهاتف رقم ${n}: ${line.min_sale_price}`, step: "items", field: "phone_line", lineIndex: index });
    if (line.condition_notes) pushIssue(issues, { key: `phone.${index}.condition_notes`, message: `الهاتف رقم ${n}: ${line.condition_notes}`, step: "items", field: "phone_line", lineIndex: index });
    if (line.images) pushIssue(issues, { key: `phone.${index}.images`, message: `الهاتف رقم ${n}: ${line.images}`, step: "items", field: "phone_line", lineIndex: index });
    if (line.form) pushIssue(issues, { key: `phone.${index}.form`, message: `الهاتف رقم ${n}: ${line.form}`, step: "items", field: "phone_line", lineIndex: index });
  });

  if (errors.form) pushIssue(issues, { key: "form", message: errors.form, step: "items", field: "form" });
  if (errors.paid_now) pushIssue(issues, { key: "paid_now", message: errors.paid_now, step: "checkout", field: "paid_now" });
  if (errors.payments) pushIssue(issues, { key: "payments", message: errors.payments, step: "checkout", field: "payments" });
  if (errors.notes) pushIssue(issues, { key: "notes", message: errors.notes, step: "checkout", field: "notes" });
  return issues;
}

export function firstErrorStep(errors: PurchaseFormErrors): PurchaseErrorStep | null {
  const issues = collectPurchaseErrors(errors);
  return issues[0]?.step ?? null;
}

export function applyServerFieldErrors(
  errors: PurchaseFormErrors,
  fields: Array<{ path: string; message_ar: string }> | undefined,
): PurchaseFormErrors {
  const mapped = mapServerFieldErrors(fields);
  const next: PurchaseFormErrors = {
    ...errors,
    productLines: errors.productLines.map((l) => ({ ...l })),
    phoneLines: errors.phoneLines.map((l) => ({ ...l })),
  };
  for (const [key, msg] of Object.entries(mapped)) {
    const p = key.match(/^productLines\.(\d+)\.(.+)$/);
    if (p) {
      const idx = Number(p[1]);
      const field = p[2] as keyof ProductLineError;
      if (next.productLines[idx]) next.productLines[idx] = { ...next.productLines[idx], [field]: msg };
      continue;
    }
    const ph = key.match(/^phoneLines\.(\d+)\.(.+)$/);
    if (ph) {
      const idx = Number(ph[1]);
      const field = ph[2] as keyof PhoneLineError;
      if (next.phoneLines[idx]) next.phoneLines[idx] = { ...next.phoneLines[idx], [field]: msg };
      continue;
    }
    (next as unknown as Record<string, unknown>)[key] = msg;
  }
  return next;
}
