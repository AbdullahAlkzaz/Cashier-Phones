import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { egpToPiasters, paymentAccountLabel, type PaymentAccountContext } from "@cashier/shared";
import { api, ApiRequestError } from "../lib/api";
import { Button, Field, Input, Select, Money, formatAmountNumber } from "./ui";
import { WalletIcon } from "../components/WalletIcon";

export type PaymentMethod = {
  code: string;
  name: string;
  type: "cash" | "wallet" | "instapay";
  identifier: string | null;
  brand: string | null;
  holder_name: string | null;
  /** Owner-only; staff never receive balances. */
  balance?: number;
};
export type PaymentSplit = { account: string; amount: number };
export type PayRow = { id: string; account: string; text: string };
export type PaymentEvaluation = {
  splits: PaymentSplit[];
  paid: number;
  remaining: number;
  valid: boolean;
  error: string;
};

const uid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
export const plain = (piasters: number) => formatAmountNumber(piasters);
/** Editable input text: never grouped, because "1,500" would parse as 1.5 in egpToPiasters. */
const amountText = (piasters: number) => formatAmountNumber(piasters, "western", false);

export const newPayRow = (account: string, text = ""): PayRow => ({ id: uid(), account, text });

export const methodLabel = (m: PaymentMethod, context: PaymentAccountContext = "general") => {
  const label = paymentAccountLabel(m, { context });
  return label === "نقدي" || !m.identifier ? label : `${label} — ${m.identifier}`;
};

/** Where a payment of this activity may go. Staff get no balances. */
export function usePaymentMethods(
  unit: "shop" | "repair",
  options: { includeMain?: boolean } = {},
) {
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const includeMain = options.includeMain === true;
  useEffect(() => {
    let alive = true;
    setLoading(true);
    api<PaymentMethod[]>(
      `/accounts/payment-methods?unit=${unit}${includeMain ? "&include_main=1" : ""}`,
    )
      .then((list) => {
        if (!alive) return;
        setMethods(list);
        setError("");
      })
      .catch((e) => {
        if (alive) setError(e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل وسائل الدفع");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [unit, includeMain]);
  return { methods, loading, error };
}

/**
 * One row = the whole total (no typing). Several rows = amounts must add up to the total exactly.
 * `allowPartial` is only for a named customer: the paid amount must be > 0 and < total, and the
 * rest is recorded as debt. Full cash never uses it, so the cash contract is unchanged.
 */
export function evaluatePayments(
  rows: PayRow[],
  total: number,
  allowPartial = false,
): PaymentEvaluation {
  if (!rows.length || total <= 0) return { splits: [], paid: 0, remaining: total, valid: false, error: "" };
  const first = rows[0]!;
  if (rows.length === 1 && !allowPartial)
    return {
      splits: [{ account: first.account, amount: total }],
      paid: total,
      remaining: 0,
      valid: Boolean(first.account),
      error: "",
    };
  if (rows.length === 1) {
    const amount = egpToPiasters(first.text);
    const error =
      amount === null || amount <= 0
        ? "اكتب المبلغ المدفوع الآن"
        : amount >= total
          ? "المدفوع يجب أن يكون أقل من الإجمالي؛ الباقي يُسجّل دينًا"
          : !first.account
            ? "اختر طريقة الدفع"
            : "";
    return {
      splits: amount && amount > 0 ? [{ account: first.account, amount }] : [],
      paid: amount && amount > 0 ? amount : 0,
      remaining: amount && amount > 0 ? total - amount : total,
      valid: !error,
      error,
    };
  }
  const splits: PaymentSplit[] = [];
  const seen = new Set<string>();
  let paid = 0;
  let error = "";
  for (const row of rows) {
    const amount = egpToPiasters(row.text);
    if (!row.account || amount === null || amount <= 0) {
      error ||= "اكتب مبلغًا صحيحًا لكل وسيلة دفع";
      continue;
    }
    if (seen.has(row.account)) error ||= "وسيلة الدفع مكررة";
    seen.add(row.account);
    splits.push({ account: row.account, amount });
    paid += amount;
  }
  const remaining = total - paid;
  if (allowPartial && !error && paid >= total)
    error = "المدفوع يجب أن يكون أقل من الإجمالي؛ الباقي يُسجّل دينًا";
  const valid = !error && (allowPartial ? paid > 0 && paid < total : remaining === 0);
  return { splits, paid, remaining, valid, error };
}

/**
 * Payment-section logic (PurchasesPage — normal + split modes). Pure, for tests:
 * - normal mode (no split rows): the whole paidNow goes to the chosen method.
 * - split mode: rows must sum to paidNow; the last row is auto-filled with the remainder.
 */
export function resolvePaymentPlan(input: {
  total: number;
  paidNow: number;
  methodsLoaded: boolean;
  activeMethod: string;
  splitRows: PayRow[];
}): {
  showMethod: boolean;
  isSplit: boolean;
  splits: PaymentSplit[];
  splitSum: number;
  buttonDisabled: boolean;
  disabledReason: string | null;
} {
  const { total, paidNow, methodsLoaded, activeMethod, splitRows } = input;
  const isSplit = splitRows.length > 0;
  const showMethod = paidNow > 0;
  if (!isSplit) {
    const noMethod = showMethod && !activeMethod;
    const splits: PaymentSplit[] = activeMethod ? [{ account: activeMethod, amount: paidNow }] : [];
    return {
      showMethod,
      isSplit: false,
      splits,
      splitSum: paidNow,
      buttonDisabled: noMethod || !methodsLoaded,
      disabledReason: noMethod ? "اختر طريقة الدفع" : null,
    };
  }
  const splits = splitRows.map((r) => ({ account: r.account, amount: egpToPiasters(r.text) ?? 0 }));
  const splitSum = splits.reduce((s, x) => s + x.amount, 0);
  const rowsInvalid = splitRows.some(
    (r) => !r.account || egpToPiasters(r.text) === null || (egpToPiasters(r.text) ?? 0) <= 0,
  );
  const mismatch = splitSum !== paidNow;
  return {
    showMethod,
    isSplit: true,
    splits,
    splitSum,
    buttonDisabled: rowsInvalid || mismatch || !methodsLoaded,
    disabledReason: rowsInvalid
      ? "كل صف يجب أن يختار وسيلة دفع ومبلغ"
      : mismatch
        ? "مجموع التوزيع يجب أن يساوي المدفوع الآن"
        : null,
  };
}

export function PaymentPanel({
  total,
  methods,
  rows,
  setRows,
  normal = false,
  selectedMethod = "",
  onSelectMethod,
  onMethodUsed,
  methodsLoading = false,
  methodsError = "",
  context = "general",
  allowPartial = false,
}: {
  total: number;
  methods: PaymentMethod[];
  rows: PayRow[];
  setRows: (rows: PayRow[]) => void;
  /** PurchasesPage: method Select + split button in normal mode; replaces the summary block. */
  normal?: boolean;
  selectedMethod?: string;
  onSelectMethod?: (code: string) => void;
  onMethodUsed?: (code: string) => void;
  methodsLoading?: boolean;
  methodsError?: string;
  context?: PaymentAccountContext;
  /** Credit sales with a named customer may leave a remaining balance. */
  allowPartial?: boolean;
}) {
  const ev = evaluatePayments(rows, total, allowPartial);
  const multi = rows.length > 1;
  const showAmounts = multi || allowPartial || (normal && rows.length > 1);
  const showRemove = multi || normal;
  const used = new Set(rows.map((r) => r.account));
  const free = methods.find((m) => !used.has(m.code));
  const rowsSum = rows.reduce((s, r) => s + (egpToPiasters(r.text) ?? 0), 0);
  const equal = rowsSum === total;
  const partialOk = allowPartial && rowsSum > 0 && rowsSum < total;
  const accepted = allowPartial ? partialOk : equal;

  function patch(id: string, change: Partial<PayRow>) {
    setRows(rows.map((r) => (r.id === id ? { ...r, ...change } : r)));
  }
  function fillRemaining(row: PayRow) {
    const current = egpToPiasters(row.text) ?? 0;
    const next = ev.remaining + current;
    if (next > 0) patch(row.id, { text: amountText(next) });
  }
  function remove(id: string) {
    setRows(rows.filter((r) => r.id !== id));
  }
  function setAccount(id: string, code: string) {
    patch(id, { account: code });
    onSelectMethod?.(code);
    onMethodUsed?.(code);
  }
  function startSplit() {
    const method = selectedMethod || methods[0]?.code;
    if (method) {
      setRows([newPayRow(method, amountText(total))]);
      onMethodUsed?.(method);
    }
  }
  function add() {
    if (!free) return;
    if (normal) {
      // آخر صف يُملأ تلقائيًا بالبقية من المدفوع الآن
      const sumOthers = rows.reduce((s, r) => s + (egpToPiasters(r.text) ?? 0), 0);
      const remainder = total - sumOthers;
      setRows([...rows, newPayRow(free.code, remainder > 0 ? amountText(remainder) : "")]);
    } else {
      const base =
        !allowPartial && rows.length === 1
          ? [{ ...rows[0]!, text: amountText(total) }]
          : rows;
      setRows([...base, newPayRow(free.code)]);
    }
  }

  const methodOption = (m: PaymentMethod, disabled: boolean) => (
    <option key={m.code} value={m.code} disabled={disabled}>
      {m.brand ? (
        <WalletIcon brand={m.brand} size={14} className="mr-2 inline-block align-[-3px]" />
      ) : null}
      {methodLabel(m, context)}
      {m.holder_name ? <span className="block text-xs text-slate-400">{m.holder_name}</span> : null}
    </option>
  );

  return (
    <div className="space-y-3">
      {normal && rows.length === 0 && (
        <div className="space-y-2">
          {methodsLoading ? (
            <div className="py-6 text-center text-slate-500">جاري تحميل وسائل الدفع…</div>
          ) : methodsError ? (
            <div className="rounded-xl bg-red-50 p-3 text-red-700">{methodsError}</div>
          ) : (
            <div className="flex items-end gap-3">
              <Field label="طريقة الدفع">
                <Select value={selectedMethod} onChange={(e) => onSelectMethod?.(e.target.value)}>
                  {methods.map((m) => (
                    <option key={m.code} value={m.code}>
                      {m.brand ? (
                        <WalletIcon brand={m.brand} size={14} className="mr-2 inline-block align-[-3px]" />
                      ) : null}
                      {methodLabel(m, context)}
                      {m.holder_name ? (
                        <span className="block text-xs text-slate-400">{m.holder_name}</span>
                      ) : null}
                    </option>
                  ))}
                </Select>
              </Field>
              <Button
                type="button"
                variant="ghost"
                className="h-[46px]"
                onClick={startSplit}
                disabled={!methods.length}
              >
                تقسيم على أكثر من وسيلة
              </Button>
            </div>
          )}
        </div>
      )}
      {rows.map((row) => (
        <div key={row.id} className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_180px_auto_auto] items-end">
          <Field label={multi ? "وسيلة الدفع" : "طريقة الدفع"}>
            <Select value={row.account} onChange={(e) => setAccount(row.id, e.target.value)}>
              {methods.map((m) => methodOption(m, m.code !== row.account && used.has(m.code)))}
            </Select>
            {(() => {
              const method = methods.find((m) => m.code === row.account);
              return method?.balance === undefined ? null : (
                <span className="mt-1 block text-xs text-slate-500">
                  الرصيد: <Money value={method.balance} tone="inherit" />
                </span>
              );
            })()}
          </Field>
          {showAmounts ? (
            <Field label="المبلغ">
              <Input inputMode="decimal" value={row.text} onChange={(e) => patch(row.id, { text: e.target.value })} />
            </Field>
          ) : (
            <div />
          )}
          {showRemove ? (
            <Button type="button" variant="ghost" className="h-[46px] px-3" onClick={() => fillRemaining(row)}>
              المتبقي
            </Button>
          ) : (
            <div />
          )}
          {showRemove ? (
            <Button
              type="button"
              variant="ghost"
              className="h-[46px] w-[46px] px-0"
              aria-label="حذف وسيلة الدفع"
              onClick={() => remove(row.id)}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </Button>
          ) : (
            <div />
          )}
        </div>
      ))}
      {normal && rows.length > 0 && (
        <div className="flex items-center justify-between text-sm">
          <span>
            موزّع {<Money value={rowsSum} />} من {<Money value={total} />}
          </span>
          <span className={accepted ? "text-emerald-700 font-semibold" : "text-red-600"}>
            {allowPartial
              ? partialOk
                ? `باقي عليه ${plain(Math.max(0, total - rowsSum))} ج.م`
                : ""
              : equal
                ? "✓"
                : ""}
          </span>
        </div>
      )}
      <Button type="button" variant="ghost" className="h-10" onClick={add} disabled={!free}>
        <Plus className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
        {normal ? "إضافة صرف آخر" : "دفع بأكثر من وسيلة"}
      </Button>
      {!normal && (
        <div className="rounded-xl bg-slate-50 p-3 text-sm space-y-1">
          <div className="flex justify-between">
            <span>المطلوب</span>
            <strong>{<Money value={total} />}</strong>
          </div>
          <div className="flex justify-between">
            <span>المدفوع</span>
            <strong>{<Money value={ev.paid} />}</strong>
          </div>
          <div className={`flex justify-between ${ev.valid ? "text-emerald-700" : ev.remaining === 0 ? "text-emerald-700" : "text-red-600"}`}>
            <span>
              {ev.remaining < 0
                ? "زيادة عن المطلوب"
                : allowPartial && ev.remaining > 0
                  ? "باقي عليه"
                  : "المتبقي"}
            </span>
            <strong>{<Money value={Math.abs(ev.remaining)} />}</strong>
          </div>
          {ev.error && <div className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{ev.error}</div>}
        </div>
      )}
    </div>
  );
}
