export type Values = Record<string, string>;

/** Shared form keys persisted via PUT /settings (one form across tabs). */
export const KEYS = [
  "shop_name",
  "shop_phone",
  "shop_phone2",
  "shop_address",
  "receipt_footer",
  "warranty_text",
  "qr_enabled",
  "qr_value",
  "qr_caption",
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

export type SettingKey = (typeof KEYS)[number];

export const SHOP_KEYS: readonly SettingKey[] = [
  "shop_name", "shop_phone", "shop_phone2", "shop_address", "receipt_footer", "warranty_text",
  "qr_enabled", "qr_value", "qr_caption",
];

export const PRINTING_KEYS: readonly SettingKey[] = KEYS.filter((k) => !(SHOP_KEYS as readonly string[]).includes(k));

/** Only keys in KEYS are ever sent. */
export function pickKeys(values: Values, keys: readonly string[] = KEYS): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of keys) if ((KEYS as readonly string[]).includes(k) && values[k] !== undefined) out[k] = values[k]!;
  return out;
}

/** Preview-only key subsets (all are members of KEYS; server merges over saved + validates). */
export const RECEIPT_PREVIEW_KEYS: readonly SettingKey[] = [...SHOP_KEYS, "receipt_paper_dots"];
export const STICKER_PREVIEW_KEYS: readonly SettingKey[] = [
  "label_width_mm", "label_height_mm", "label_gap_mm", "label_density", "label_speed",
  "label_direction", "label_offset_x", "label_offset_y",
];
