/**
 * Opening balance typed in the "add wallet" form.
 * `parsed` is the result of parseEgp(raw): null means "not a plain amount".
 * An empty box is fine (= 0). Anything else that does not parse must be an error,
 * otherwise "35,000" would be saved as 0 with a success toast.
 */
export const OPENING_BALANCE_FORMAT_MESSAGE =
  "اكتب الرصيد بالأرقام فقط من غير فواصل، مثل 35000 أو 1500.50";

export function openingBalanceError(raw: string, parsed: number | null): string | null {
  if (raw.trim() === "") return null;
  return parsed === null ? OPENING_BALANCE_FORMAT_MESSAGE : null;
}
