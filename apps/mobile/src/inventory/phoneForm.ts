import { egpToPiasters, isValidImei } from "@cashier/shared";
import type { NewPhoneItemBody, NewPhonesBody, UsedPhoneBody } from "../lib/api";
import { normalizeCode } from "../sales/scanMatch";

export type PhoneCondition = "new" | "used";

export interface PhoneDeviceValues {
  imei: string;
  imei2: string;
  serial: string;
  storage: string;
  color: string;
  cost_price: string;
  sale_price: string;
}

export type PhoneDeviceField = keyof PhoneDeviceValues;
export type PhoneDeviceErrors = Partial<Record<PhoneDeviceField, string>>;

export interface PhoneFormValues {
  /** Explicit brand from a catalog pick; cleared on manual model-name edits. */
  brand: string;
  model_name: string;
  condition: PhoneCondition;
  devices: PhoneDeviceValues[];
  min_sale_price: string;
  condition_notes: string;
}

export interface PhoneFormErrors {
  model_name?: string;
  min_sale_price?: string;
  condition_notes?: string;
  images?: string;
  /** A form-wide problem such as "no devices" or "more than 100 devices". */
  form?: string;
  /** Aligned with `values.devices` by index. */
  devices: PhoneDeviceErrors[];
}

export interface ParsedPhoneDevice {
  imei: string;
  imei2?: string;
  serial?: string;
  storage?: string;
  color?: string;
  costPrice: number;
  salePrice: number;
}

export interface PhoneFormParsed {
  /** Set only when the user picked a catalog suggestion (no guessing). */
  brand?: string;
  modelName: string;
  condition: PhoneCondition;
  devices: ParsedPhoneDevice[];
  /** Only for used phones. */
  minSalePrice?: number;
  /** Only for used phones. */
  conditionNotes?: string;
}

export const CONDITION_OPTIONS: Array<{ key: PhoneCondition; label: string }> = [
  { key: "new", label: "جديد" },
  { key: "used", label: "مستعمل" },
];

export const MAX_PHONE_DEVICES = 100;
export const MAX_PHONE_IMAGES = 5;

export function emptyPhoneDevice(): PhoneDeviceValues {
  return {
    imei: "",
    imei2: "",
    serial: "",
    storage: "",
    color: "",
    cost_price: "",
    sale_price: "",
  };
}

export function emptyPhoneForm(): PhoneFormValues {
  return {
    brand: "",
    model_name: "",
    condition: "new",
    devices: [emptyPhoneDevice()],
    min_sale_price: "",
    condition_notes: "",
  };
}

/** Any typed value or chosen photo means leaving the form must ask first. */
export function phoneFormIsDirty(values: PhoneFormValues, imageCount: number): boolean {
  if (imageCount > 0) return true;
  if (values.brand.trim() || values.model_name.trim() || values.condition_notes.trim() || values.min_sale_price.trim()) return true;
  if (values.condition !== "new") return true;
  if (values.devices.length !== 1) return true;
  const [device] = values.devices;
  if (!device) return false;
  return (Object.keys(device) as PhoneDeviceField[]).some((field) => device[field].trim() !== "");
}

function moneyValue(text: string): number | null {
  const value = egpToPiasters(text);
  if (value === null || !Number.isSafeInteger(value)) return null;
  return value;
}

function optionalText(text: string): string | undefined {
  const value = text.trim();
  return value === "" ? undefined : value;
}

function emptyErrors(devices: PhoneDeviceValues[]): PhoneFormErrors {
  return { devices: devices.map(() => ({})) };
}

function sumErrors(errors: PhoneFormErrors): boolean {
  if (errors.model_name || errors.min_sale_price || errors.condition_notes || errors.images || errors.form)
    return true;
  return errors.devices.some((device) => Object.keys(device).length > 0);
}

export function hasPhoneErrors(errors: PhoneFormErrors): boolean {
  return sumErrors(errors);
}

/**
 * Local validation before any request. IMEIs are normalised first (Arabic digits),
 * checked with the shared Luhn rule, and rejected when repeated anywhere in the form.
 */
export function validatePhoneForm(
  values: PhoneFormValues,
  options: { imageCounts: number[] },
): { errors: PhoneFormErrors; parsed?: PhoneFormParsed } {
  const errors = emptyErrors(values.devices);

  const modelName = values.model_name.trim();
  if (!modelName) errors.model_name = "اسم الموديل مطلوب";
  else if (modelName.length > 120) errors.model_name = "اسم الموديل أطول من 120 حرف";

  const used = values.condition === "used";
  if (used && values.devices.length !== 1) {
    errors.form = "الهاتف المستعمل جهاز واحد فقط";
  }
  if (!used && values.devices.length === 0) {
    errors.form = "أضف جهازًا واحدًا على الأقل";
  }
  if (!used && values.devices.length > MAX_PHONE_DEVICES) {
    errors.form = `الحد الأقصى ${MAX_PHONE_DEVICES} جهاز`;
  }

  const seen = new Map<string, true>();
  const parsedDevices: ParsedPhoneDevice[] = [];

  values.devices.forEach((device, index) => {
    const deviceErrors: PhoneDeviceErrors = errors.devices[index] ?? {};
    errors.devices[index] = deviceErrors;

    const imei = normalizeCode(device.imei);
    if (!imei) deviceErrors.imei = "IMEI1 مطلوب";
    else if (!isValidImei(imei)) deviceErrors.imei = "رقم IMEI غير صحيح (14 أو 15 رقم)";
    else if (seen.has(imei)) deviceErrors.imei = "رقم IMEI مكرر في الفورم";
    else seen.set(imei, true);

    const rawImei2 = normalizeCode(device.imei2);
    let imei2: string | undefined;
    if (rawImei2) {
      if (rawImei2 === imei) deviceErrors.imei2 = "IMEI2 لازم يختلف عن IMEI1";
      else if (!isValidImei(rawImei2)) deviceErrors.imei2 = "رقم IMEI2 غير صحيح (14 أو 15 رقم)";
      else if (seen.has(rawImei2)) deviceErrors.imei2 = "رقم IMEI مكرر في الفورم";
      else {
        seen.set(rawImei2, true);
        imei2 = rawImei2;
      }
    }

    const serial = optionalText(device.serial);
    if (serial && serial.length > 60) deviceErrors.serial = "السيريال أطول من 60 حرف";

    const storage = optionalText(device.storage);
    if (storage && storage.length > 40) deviceErrors.storage = "السعة أطول من 40 حرف";
    const color = optionalText(device.color);
    if (color && color.length > 40) deviceErrors.color = "اللون أطول من 40 حرف";

    const cost = moneyValue(device.cost_price);
    if (cost === null) deviceErrors.cost_price = "أدخل سعر الشراء بصورة صحيحة";
    else if (cost <= 0) deviceErrors.cost_price = "سعر الشراء لازم يكون أكبر من صفر";

    const sale = moneyValue(device.sale_price);
    if (sale === null) deviceErrors.sale_price = "أدخل سعر البيع بصورة صحيحة";
    else if (sale <= 0) deviceErrors.sale_price = "سعر البيع لازم يكون أكبر من صفر";

    parsedDevices.push({
      imei,
      ...(imei2 ? { imei2 } : {}),
      ...(serial ? { serial } : {}),
      ...(!used && storage ? { storage } : {}),
      ...(!used && color ? { color } : {}),
      costPrice: cost ?? 0,
      salePrice: sale ?? 0,
    });
  });

  let minSalePrice: number | undefined;
  let conditionNotes: string | undefined;
  if (used) {
    const minSale = moneyValue(values.min_sale_price);
    if (minSale === null) errors.min_sale_price = "أدخل الحد الأدنى للبيع بصورة صحيحة";
    else if (minSale <= 0) errors.min_sale_price = "الحد الأدنى للبيع لازم يكون أكبر من صفر";
    else minSalePrice = minSale;

    const sale = parsedDevices[0]?.salePrice;
    if (minSale !== null && minSale > 0 && sale !== undefined && minSale > sale)
      errors.min_sale_price = "الحد الأدنى للبيع لازم يكون ≤ سعر البيع";

    const notes = values.condition_notes.trim();
    if (!notes) errors.condition_notes = "ملاحظات الحالة مطلوبة";
    else if (notes.length > 500) errors.condition_notes = "الملاحظات أطول من 500 حرف";
    conditionNotes = notes;

    if ((options.imageCounts[0] ?? 0) < 1)
      errors.images = "صورة واحدة على الأقل للهاتف المستعمل";
  }

  if (sumErrors(errors)) return { errors };

  const brand = values.brand.trim();
  return {
    errors,
    parsed: {
      ...(brand ? { brand } : {}),
      modelName,
      condition: values.condition,
      devices: parsedDevices,
      ...(used && minSalePrice !== undefined ? { minSalePrice } : {}),
      ...(used && conditionNotes ? { conditionNotes } : {}),
    },
  };
}

export function buildNewPhonesPayload(parsed: PhoneFormParsed): NewPhonesBody {
  const items: NewPhoneItemBody[] = parsed.devices.map((device) => ({
    imei: device.imei,
    ...(device.imei2 ? { imei2: device.imei2 } : {}),
    ...(device.serial ? { serial: device.serial } : {}),
    ...(device.storage ? { storage: device.storage } : {}),
    ...(device.color ? { color: device.color } : {}),
    cost_price: device.costPrice,
    sale_price: device.salePrice,
  }));
  return {
    ...(parsed.brand ? { brand: parsed.brand } : {}),
    model_name: parsed.modelName,
    items,
  };
}

export function buildUsedPhonePayload(parsed: PhoneFormParsed): UsedPhoneBody {
  const device = parsed.devices[0];
  return {
    ...(parsed.brand ? { brand: parsed.brand } : {}),
    model_name: parsed.modelName,
    imei: device?.imei ?? "",
    ...(device?.imei2 ? { imei2: device.imei2 } : {}),
    ...(device?.serial ? { serial: device.serial } : {}),
    cost_price: device?.costPrice ?? 0,
    sale_price: device?.salePrice ?? 0,
    min_sale_price: parsed.minSalePrice ?? 0,
    condition_notes: parsed.conditionNotes ?? "",
  };
}

/**
 * Scanned IMEIs are rejected before filling the field when the same number is
 * already used anywhere in the form (another device, or IMEI2 = IMEI1).
 */
export function imeiScanConflict(
  devices: PhoneDeviceValues[],
  target: { index: number; field: "imei" | "imei2" },
  code: string,
): string | null {
  const wanted = normalizeCode(code);
  if (!wanted) return null;
  const repeated = devices.some((device, index) =>
    (["imei", "imei2"] as const).some(
      (field) =>
        !(index === target.index && field === target.field) &&
        normalizeCode(device[field]) === wanted,
    ),
  );
  return repeated ? "رقم IMEI مكرر في الفورم" : null;
}

const DEVICE_FIELDS: PhoneDeviceField[] = [
  "imei",
  "imei2",
  "serial",
  "storage",
  "color",
  "cost_price",
  "sale_price",
];

/** Server VALIDATION errors use API paths ("items.0.imei", "min_sale_price", ...). */
/** Explicit catalog pick stores brand+model (never the combined label). */
export function applyPhoneModelSuggestion(
  values: PhoneFormValues,
  item: { brand?: string; model?: string; label: string },
): PhoneFormValues {
  const brand = item.brand?.trim() ?? "";
  const model = item.model?.trim() || item.label;
  return { ...values, brand, model_name: model };
}

/** Manual typing after a pick clears the stored brand (model name may mean something else). */
export function clearPickedPhoneBrand(values: PhoneFormValues): PhoneFormValues {
  return values.brand ? { ...values, brand: "" } : values;
}

export function serverPhoneFieldErrors(fields: Array<{ path: string; message_ar: string }> | undefined): PhoneFormErrors {
  const errors: PhoneFormErrors = { devices: [] };
  const deviceError = (index: number): PhoneDeviceErrors => {
    errors.devices[index] ??= {};
    return errors.devices[index]!;
  };

  for (const field of fields ?? []) {
    if (field.path === "model_name") {
      errors.model_name = field.message_ar;
      continue;
    }
    if (field.path === "min_sale_price") {
      errors.min_sale_price = field.message_ar;
      continue;
    }
    if (field.path === "condition_notes") {
      errors.condition_notes = field.message_ar;
      continue;
    }

    const itemMatch = /^items\.(\d+)\.(.+)$/.exec(field.path);
    if (itemMatch) {
      const index = Number(itemMatch[1]);
      const key = itemMatch[2] as PhoneDeviceField;
      if (DEVICE_FIELDS.includes(key)) deviceError(index)[key] = field.message_ar;
      continue;
    }

    const key = field.path as PhoneDeviceField;
    if (DEVICE_FIELDS.includes(key)) deviceError(0)[key] = field.message_ar;
  }

  return errors;
}
