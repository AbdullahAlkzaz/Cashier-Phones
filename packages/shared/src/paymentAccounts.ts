/**
 * Display names for payment accounts.
 * Real account names stay untouched in the database; accounts/closing screens must not use this.
 * Detection is by stable code/type, never by comparing the Arabic name text.
 */
export type PaymentAccountRef = {
  id?: number | null;
  code?: string | null;
  type?: string | null;
  name?: string | null;
};

export type PaymentAccountContext = "general" | "repairs";

const CASH = "cash";
const SHOP = "shop";
const REPAIR = "repair";

export function isCashAccount(account: PaymentAccountRef | null | undefined): boolean {
  return Boolean(account && (account.type === CASH || account.code === SHOP || account.code === REPAIR));
}

/**
 * `prefix` is used by labels such as "استرداد نقدي · خزنة المحل":
 * once the account resolves to "نقدي", the redundant cashbox suffix is dropped.
 */
export function paymentAccountLabel(
  account: PaymentAccountRef | null | undefined,
  options: { context?: PaymentAccountContext; prefix?: string } = {},
): string {
  if (!account) return "—";
  const context = options.context ?? "general";
  const cashName = account.code === SHOP || (context === "repairs" && account.code === REPAIR);
  const typeName =
    account.type === "instapay" ? "إنستاباي" : account.type === "wallet" ? "محفظة" : "";
  const name = cashName ? "نقدي" : account.name || typeName || account.code || "—";
  if (!options.prefix) return name;
  return name === "نقدي" ? options.prefix : `${options.prefix} · ${name}`;
}
