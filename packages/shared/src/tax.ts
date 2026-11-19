export interface TaxSettings {
  enabled: boolean;
  /** basis points: 1400 = 14% */
  rateBp: number;
}

export interface InvoiceTotals {
  subtotal: number;
  discount: number;
  taxableAmount: number;
  /** snapshot to store on the invoice: 0 when tax is disabled */
  taxRateBp: number;
  tax: number;
  total: number;
}

/**
 * The ONLY place that computes invoice totals and tax (exclusive tax).
 * Tax is disabled by default; when disabled tax = 0 and taxRateBp = 0.
 */
export function computeInvoiceTotals(
  lineTotals: number[],
  discount: number,
  taxSettings: TaxSettings,
): InvoiceTotals {
  for (const n of [...lineTotals, discount]) {
    if (!Number.isInteger(n) || n < 0)
      throw new Error("amounts must be non-negative integer piasters");
  }
  const subtotal = lineTotals.reduce((a, b) => a + b, 0);
  if (discount > subtotal) throw new Error("discount exceeds subtotal");
  const taxableAmount = subtotal - discount;
  const taxRateBp = taxSettings.enabled ? taxSettings.rateBp : 0;
  const tax = Math.round((taxableAmount * taxRateBp) / 10000);
  return {
    subtotal,
    discount,
    taxableAmount,
    taxRateBp,
    tax,
    total: taxableAmount + tax,
  };
}
