import { egpToPiasters } from "@cashier/shared";
import { normalizeDigits } from "../sales/qtyInput";
import { normalizeCode } from "../sales/scanMatch";

export type ProductType = "accessory" | "spare_part";

export type ProductFormField =
  | "name"
  | "type"
  | "category_id"
  | "sku"
  | "barcode"
  | "cost_price"
  | "sale_price"
  | "opening_qty"
  | "min_qty";

export type ProductFormErrors = Partial<Record<ProductFormField, string>>;

export interface ProductFormValues {
  name: string;
  type: ProductType;
  category_id: string;
  sku: string;
  barcode: string;
  cost_price: string;
  sale_price: string;
  opening_qty: string;
  min_qty: string;
}

/** The fields the edit form needs from the current product (a profile row satisfies this). */
export interface ProductFormOriginal {
  id: number;
  name: string;
  type: string;
  sku?: string | null;
  barcode?: string | null;
  category_id?: number | null;
  cost_price?: number | null;
  sale_price: number;
  min_qty?: number | null;
}

export interface ProductFormParsed {
  name: string;
  type: ProductType;
  categoryId: number | null;
  sku: string;
  barcode: string;
  costPrice: number;
  salePrice: number;
  openingQty: number;
  minQty: number;
}

export interface ProductCreateBody {
  name: string;
  type: ProductType;
  category_id: number | null;
  sku?: string;
  barcode?: string;
  cost_price: number;
  sale_price: number;
  opening_qty: number;
  min_qty: number;
}

export interface ProductPatchBody {
  name?: string;
  type?: ProductType;
  category_id?: number | null;
  sku?: string;
  barcode?: string | null;
  cost_price?: number;
  sale_price?: number;
  min_qty?: number;
}

export const PRODUCT_TYPE_OPTIONS: Array<{ key: ProductType; label: string }> = [
  { key: "accessory", label: "إكسسوار" },
  { key: "spare_part", label: "قطعة غيار" },
];

/** "12.50" without a trailing ".00", accepting integer piasters only. */
export function piastersToInput(piasters: number | null | undefined): string {
  const value = Math.max(0, Math.round(Number(piasters ?? 0)));
  const whole = Math.floor(value / 100);
  const fraction = value % 100;
  return fraction === 0 ? String(whole) : `${whole}.${String(fraction).padStart(2, "0")}`;
}

export function emptyProductForm(): ProductFormValues {
  return {
    name: "",
    type: "accessory",
    category_id: "",
    sku: "",
    barcode: "",
    cost_price: "0",
    sale_price: "0",
    opening_qty: "0",
    min_qty: "0",
  };
}

/** Same initial values as the desktop ProductForm; `orig` is only used when editing. */
export function productFormValues(orig?: ProductFormOriginal | null): ProductFormValues {
  if (!orig) return emptyProductForm();
  return {
    name: orig.name ?? "",
    type: orig.type === "spare_part" ? "spare_part" : "accessory",
    category_id: orig.category_id ? String(orig.category_id) : "",
    sku: orig.sku ?? "",
    barcode: orig.barcode ?? "",
    cost_price: piastersToInput(orig.cost_price),
    sale_price: piastersToInput(orig.sale_price),
    opening_qty: "0",
    min_qty: String(orig.min_qty ?? 0),
  };
}

export function productFormIsDirty(values: ProductFormValues, original: ProductFormValues): boolean {
  return (Object.keys(values) as ProductFormField[]).some(
    (field) => values[field] !== original[field],
  );
}

function wholeNumber(text: string): number | null {
  const digits = normalizeDigits(text).trim();
  if (!/^\d+$/.test(digits)) return null;
  const value = Number(digits);
  return Number.isSafeInteger(value) ? value : null;
}

function categoryId(text: string): number | null | undefined {
  const digits = normalizeDigits(text).trim();
  if (!digits) return null;
  if (!/^\d+$/.test(digits)) return undefined;
  const value = Number(digits);
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/**
 * Local validation before any request. `editing` turns off the create-only opening quantity,
 * and `canViewCost` hides and ignores the cost field for users without view.cost.
 */
export function validateProductForm(
  values: ProductFormValues,
  options: { editing: boolean; canViewCost: boolean },
): { errors: ProductFormErrors; parsed?: ProductFormParsed } {
  const errors: ProductFormErrors = {};

  const name = values.name.trim();
  if (!name) errors.name = "اسم المنتج مطلوب";

  const type: ProductType = values.type === "spare_part" ? "spare_part" : "accessory";

  const category = categoryId(values.category_id);
  if (category === undefined) errors.category_id = "اختر تصنيفًا صحيحًا";

  const cost = options.canViewCost ? egpToPiasters(values.cost_price) : 0;
  if (cost === null) errors.cost_price = "أدخل التكلفة بصورة صحيحة";

  const sale = egpToPiasters(values.sale_price);
  if (sale === null) errors.sale_price = "أدخل سعر البيع بصورة صحيحة";

  let openingQty = 0;
  if (!options.editing) {
    const parsed = wholeNumber(values.opening_qty);
    if (parsed === null) errors.opening_qty = "أدخل الكمية الافتتاحية بصورة صحيحة";
    else openingQty = parsed;
  }

  const minQty = wholeNumber(values.min_qty);
  if (minQty === null) errors.min_qty = "أدخل الحد الأدنى بصورة صحيحة";

  if (Object.keys(errors).length > 0) return { errors };

  return {
    errors,
    parsed: {
      name,
      type,
      categoryId: category ?? null,
      sku: normalizeCode(values.sku),
      barcode: normalizeCode(values.barcode),
      costPrice: cost ?? 0,
      salePrice: sale ?? 0,
      openingQty,
      minQty: minQty ?? 0,
    },
  };
}

export function buildProductCreateBody(parsed: ProductFormParsed): ProductCreateBody {
  return {
    name: parsed.name,
    type: parsed.type,
    category_id: parsed.categoryId,
    ...(parsed.sku ? { sku: parsed.sku } : {}),
    ...(parsed.barcode ? { barcode: parsed.barcode } : {}),
    cost_price: parsed.costPrice,
    sale_price: parsed.salePrice,
    opening_qty: parsed.openingQty,
    min_qty: parsed.minQty,
  };
}

/**
 * Sends only the fields that actually changed. Cost is never sent without view.cost, and a price
 * field is included only when its piaster value changed (that is what writes the audit row).
 * An empty SKU is omitted (the server keeps it); an emptied barcode is sent as null to clear it.
 */
export function buildProductPatch(
  parsed: ProductFormParsed,
  original: ProductFormOriginal,
  canViewCost: boolean,
): ProductPatchBody {
  const patch: ProductPatchBody = {};

  if (parsed.name !== (original.name ?? "").trim()) patch.name = parsed.name;
  if (parsed.type !== original.type) patch.type = parsed.type;
  if (parsed.categoryId !== (original.category_id ?? null)) patch.category_id = parsed.categoryId;

  if (parsed.sku && parsed.sku !== (original.sku ?? "").trim()) patch.sku = parsed.sku;
  // Compare with the raw stored value so a legacy Arabic-digit barcode is rewritten on save.
  if (parsed.barcode !== (original.barcode ?? "").trim())
    patch.barcode = parsed.barcode === "" ? null : parsed.barcode;

  if (canViewCost && parsed.costPrice !== Number(original.cost_price ?? 0))
    patch.cost_price = parsed.costPrice;
  if (parsed.salePrice !== Number(original.sale_price ?? 0)) patch.sale_price = parsed.salePrice;
  if (parsed.minQty !== Number(original.min_qty ?? 0)) patch.min_qty = parsed.minQty;

  return patch;
}

export function hasProductPatch(patch: ProductPatchBody): boolean {
  return Object.keys(patch).length > 0;
}

/** Server VALIDATION errors use API field names; unknown paths are ignored. */
export function serverFieldErrors(
  fields: Array<{ path: string; message_ar: string }> | undefined,
): ProductFormErrors {
  const errors: ProductFormErrors = {};
  const known: ProductFormField[] = [
    "name",
    "type",
    "category_id",
    "sku",
    "barcode",
    "cost_price",
    "sale_price",
    "opening_qty",
    "min_qty",
  ];
  for (const field of fields ?? []) {
    if ((known as string[]).includes(field.path))
      errors[field.path as ProductFormField] = field.message_ar;
  }
  return errors;
}
