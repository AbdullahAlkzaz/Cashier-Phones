import { useCallback, useEffect, useRef, useState } from "react";
import {
  recurringStatusTone,
  type RecurringPeriod,
  type RecurringStatus,
} from "@cashier/shared";
import { api } from "../../lib/api";
import { ar } from "../../lib/ar";
import { usePermissions } from "../../lib/usePermissions";
import { useToast } from "../../components/Toast";
import { Button, Input, Select, formatAmountNumber } from "../../components/ui";
import { ErrorSummary } from "../../components/forms/ErrorSummary";
import { FormField } from "../../components/forms/FormField";
import { useFormValidation, type FieldSpec, type FormError } from "../../components/forms/useFormValidation";
import {
  Badge,
  ErrorBox,
  errorText,
  moneyText,
  parseEgp,
  type Account,
} from "./shared";

const t = ar.accounts;

export type RecurringPeriodView = {
  period_key: string;
  due_date: string;
  status: RecurringStatus;
  days_until_due: number;
};
export type RecurringItem = {
  id: number;
  name: string;
  category_id: number;
  category_name: string;
  amount: number;
  is_variable: boolean;
  period: RecurringPeriod;
  due_day: number;
  due_month: number | null;
  default_account: string | null;
  business_unit: "shop" | "repair" | "service";
  remind_days_before: number;
  start_date: string;
  is_active: boolean;
  periods: RecurringPeriodView[];
  handled_periods: string[];
};

type Target = { item: RecurringItem; period: RecurringPeriodView };
type Warning = { code?: string; message_ar?: string } | null | undefined;

const PAY_SPECS: FieldSpec[] = [
  { id: "rec-pay-amount", label: t.amountLabel },
  { id: "rec-pay-account", label: t.recurring.payAccount },
];
const SKIP_SPECS: FieldSpec[] = [{ id: "rec-skip-reason", label: t.recurring.skipReason }];

function warningTitle(code: string | undefined): string {
  const map = t.lowBalance as Record<string, string>;
  return code && code !== "generic" && map[code] ? map[code] : t.lowBalance.generic;
}

export function RecurringExpensesPanel({
  accounts,
  onChanged,
}: {
  accounts: Account[];
  onChanged: () => void;
}) {
  const { can } = usePermissions();
  const canPay = can("action.recurring.pay");
  const canSkip = can("action.recurring.skip");
  const { toast } = useToast();
  const [items, setItems] = useState<RecurringItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [payTarget, setPayTarget] = useState<Target | null>(null);
  const [skipTarget, setSkipTarget] = useState<Target | null>(null);
  const [amount, setAmount] = useState("");
  const [payAccount, setPayAccount] = useState("");
  const [reason, setReason] = useState("");
  const payBusy = useRef(false);
  const skipBusy = useRef(false);
  const payForm = useFormValidation();
  const skipForm = useFormValidation();

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await api<{ items: RecurringItem[] }>("/recurring-expenses/due");
      setItems(Array.isArray(res?.items) ? res.items : []);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, tick]);

  const orderedAccounts = [...accounts].sort(
    (a, b) => Number(b.code === "main") - Number(a.code === "main"),
  );

  function openPay(target: Target) {
    setPayTarget(target);
    setAmount(target.item.is_variable ? "" : formatAmountNumber(target.item.amount));
    setPayAccount(
      target.item.default_account && accounts.some((a) => a.code === target.item.default_account)
        ? target.item.default_account
        : (orderedAccounts[0]?.code ?? "shop"),
    );
    payForm.setErrors([]);
    setSkipTarget(null);
  }

  function openSkip(target: Target) {
    setSkipTarget(target);
    setReason("");
    skipForm.setErrors([]);
    setPayTarget(null);
  }

  function banner(warning: Warning) {
    if (!warning) return;
    toast({
      kind: "warning",
      title: warningTitle(warning.code),
      message: warning.message_ar || warningTitle(warning.code),
    });
  }

  async function submitPay() {
    if (!payTarget || payBusy.current) return;
    const piasters = parseEgp(amount);
    const local: FormError[] = [];
    if (piasters === null || piasters <= 0)
      local.push({ fieldId: "rec-pay-amount", label: t.amountLabel, message: t.recurring.invalidAmount });
    if (!payAccount)
      local.push({ fieldId: "rec-pay-account", label: t.recurring.payAccount, message: t.expenses.account });
    if (payForm.validate(PAY_SPECS, null, {}, local).length) {
      payForm.focusFirst();
      return;
    }
    payBusy.current = true;
    try {
      const res = await api<{ warning?: Warning }>(
        `/recurring-expenses/${payTarget.item.id}/pay`,
        {
          method: "POST",
          body: {
            period_key: payTarget.period.period_key,
            amount: piasters,
            account: payAccount,
          },
        },
      );
      banner(res?.warning);
      toast({ kind: "success", title: t.recurring.paid, message: payTarget.item.name });
      setPayTarget(null);
      setTick((n) => n + 1);
      onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      payBusy.current = false;
    }
  }

  async function submitSkip() {
    if (!skipTarget || skipBusy.current) return;
    const local: FormError[] = [];
    if (reason.trim().length < 2)
      local.push({
        fieldId: "rec-skip-reason",
        label: t.recurring.skipReason,
        message: t.recurring.skipReasonRequired,
      });
    if (skipForm.validate(SKIP_SPECS, null, {}, local).length) {
      skipForm.focusFirst();
      return;
    }
    skipBusy.current = true;
    try {
      await api(`/recurring-expenses/${skipTarget.item.id}/skip`, {
        method: "POST",
        body: { period_key: skipTarget.period.period_key, reason: reason.trim() },
      });
      toast({ kind: "success", title: t.recurring.skipped, message: skipTarget.item.name });
      setSkipTarget(null);
      setTick((n) => n + 1);
      onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      skipBusy.current = false;
    }
  }

  return (
    <div className="space-y-3">
      {loading && <p className="text-sm text-slate-500">{ar.common.loading}</p>}
      {error && <ErrorBox>{error}</ErrorBox>}
      {!loading && items.length === 0 && (
        <p className="text-sm text-slate-500">{t.recurring.empty}</p>
      )}
      {items.map((item) =>
        item.periods.map((period) => {
          const target: Target = { item, period };
          const active = payTarget?.item.id === item.id && payTarget.period.period_key === period.period_key;
          const skipping = skipTarget?.item.id === item.id && skipTarget.period.period_key === period.period_key;
          return (
            <div key={`${item.id}-${period.period_key}`} className="rounded-xl border border-slate-200 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-800">
                    {item.name}
                    {item.is_variable && (
                      <span className="mr-2 text-xs text-slate-500">{t.recurring.approximate}</span>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    <span dir="ltr">{moneyText(item.amount)}</span> · {t.recurring.dueDate}:{" "}
                    <span dir="ltr">{period.due_date}</span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={recurringStatusTone(period.status)}>
                    {t.recurring.status[period.status]}
                  </Badge>
                  {canPay && (
                    <Button className="h-8" onClick={() => openPay(target)}>
                      {t.recurring.pay}
                    </Button>
                  )}
                  {canSkip && (
                    <Button variant="ghost" className="h-8" onClick={() => openSkip(target)}>
                      {t.recurring.skip}
                    </Button>
                  )}
                </div>
              </div>

              {canPay && active && (
                <form
                  className="mt-3 space-y-3 border-t border-slate-100 pt-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submitPay();
                  }}
                >
                  <ErrorSummary form={payForm} />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormField id="rec-pay-amount" label={t.amountLabel} form={payForm}>
                      <Input
                        inputMode="decimal"
                        value={amount}
                        onChange={(event) => setAmount(event.target.value)}
                      />
                    </FormField>
                    <FormField id="rec-pay-account" label={t.recurring.payAccount} form={payForm}>
                      <Select value={payAccount} onChange={(event) => setPayAccount(event.target.value)}>
                        {orderedAccounts.map((a) => (
                          <option key={a.code} value={a.code}>
                            {a.name}
                          </option>
                        ))}
                      </Select>
                    </FormField>
                  </div>
                  <div className="flex gap-2">
                    <Button type="submit">{t.recurring.confirmPay}</Button>
                    <Button type="button" variant="ghost" onClick={() => setPayTarget(null)}>
                      {t.recurring.cancel}
                    </Button>
                  </div>
                </form>
              )}

              {canSkip && skipping && (
                <form
                  className="mt-3 space-y-3 border-t border-slate-100 pt-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submitSkip();
                  }}
                >
                  <ErrorSummary form={skipForm} />
                  <FormField id="rec-skip-reason" label={t.recurring.skipReason} form={skipForm}>
                    <Input maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
                  </FormField>
                  <div className="flex gap-2">
                    <Button type="submit">{t.recurring.confirmSkip}</Button>
                    <Button type="button" variant="ghost" onClick={() => setSkipTarget(null)}>
                      {t.recurring.cancel}
                    </Button>
                  </div>
                </form>
              )}
            </div>
          );
        }),
      )}
    </div>
  );
}
