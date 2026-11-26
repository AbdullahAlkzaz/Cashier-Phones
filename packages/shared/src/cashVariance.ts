/** Closing differences that change the physical cash in a drawer, as opposed to manual adjustments. */
export type CashVarianceRefType = "cash_shortage" | "cash_surplus";

export function isCashVariance(
  refType: string | null | undefined,
): refType is CashVarianceRefType {
  return refType === "cash_shortage" || refType === "cash_surplus";
}
