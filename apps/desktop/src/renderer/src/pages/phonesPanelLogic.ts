import { egpToPiasters } from "@cashier/shared";

export type OpeningPhoneRow = {
  imei: string;
  imei2: string;
  serial: string;
  storage?: string;
  color?: string;
  cost: string;
  sale: string;
};

export type OpeningPhoneBodyBase = {
  model_name: string;
  brand?: string;
};

function clean(text: string): string | undefined {
  const value = text.trim();
  return value ? value : undefined;
}

/** Builds the /phones/new request body. `brand` is included only when explicitly picked from catalog. */
export function buildNewPhoneBatchBody(input: {
  modelName: string;
  brand?: string | null;
  rows: OpeningPhoneRow[];
}): OpeningPhoneBodyBase & {
  items: Array<{
    storage?: string;
    color?: string;
    serial?: string;
    imei: string;
    imei2?: string;
    cost_price: number;
    sale_price: number;
  }>;
} {
  const brand = input.brand?.trim();
  return {
    ...(brand ? { brand } : {}),
    model_name: input.modelName.trim(),
    items: input.rows.map((r) => ({
      storage: clean(r.storage ?? ""),
      color: clean(r.color ?? ""),
      serial: clean(r.serial),
      imei: r.imei,
      imei2: clean(r.imei2),
      cost_price: egpToPiasters(r.cost)!,
      sale_price: egpToPiasters(r.sale)!,
    })),
  };
}

/** Builds the /phones/used request body. `brand` is included only when explicitly picked from catalog. */
export function buildUsedPhoneBody(input: {
  modelName: string;
  brand?: string | null;
  row: OpeningPhoneRow;
  minSale: string;
  conditionNotes: string;
}): OpeningPhoneBodyBase & {
  imei: string;
  imei2?: string;
  serial?: string;
  cost_price: number;
  sale_price: number;
  min_sale_price: number;
  condition_notes?: string;
} {
  const brand = input.brand?.trim();
  return {
    ...(brand ? { brand } : {}),
    model_name: input.modelName.trim(),
    imei: input.row.imei,
    imei2: clean(input.row.imei2),
    serial: clean(input.row.serial),
    cost_price: egpToPiasters(input.row.cost)!,
    sale_price: egpToPiasters(input.row.sale)!,
    min_sale_price: egpToPiasters(input.minSale)!,
    condition_notes: input.conditionNotes || undefined,
  };
}

/** Manual typing after a catalog pick clears the stored brand (name may now mean a different device). */
export function shouldClearPickedBrand(selectedLabel: string | null, nextText: string): boolean {
  return !(selectedLabel != null && nextText.trim() === selectedLabel.trim());
}
