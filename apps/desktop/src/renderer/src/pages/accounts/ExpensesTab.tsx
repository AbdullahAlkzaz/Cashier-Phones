import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import { ar } from "../../lib/ar";
import { useOwner } from "../../lib/useOwner";
import { useToast } from "../../components/Toast";
import { Button, Card, Input, Select, Table } from "../../components/ui";
import { ErrorSummary } from "../../components/forms/ErrorSummary";
import { FormField } from "../../components/forms/FormField";
import { useFormValidation, type FieldSpec, type FormError } from "../../components/forms/useFormValidation";
import { RecurringExpensesManager } from "./RecurringExpensesManager";
import {
  Badge,
  EmptyRow,
  ErrorBox,
  Money,
  errorText,
  formatDateTime,
  kindLabel,
  moneyText,
  parseEgp,
  type Account,
  type Ledger,
  type LedgerItem,
} from "./shared";

const t = ar.accounts;
const RECENT = 10;

type Category = { id: number; name: string; is_recurring: number; affects_profit: number };
type LowBalanceCode = "SAFE_LOW" | "DRAWER_LOW" | "WALLET_LOW";
const SPECS: FieldSpec[] = [
  { id: "expense-account", label: t.expenses.account },
  { id: "expense-category", label: t.expenses.category },
  { id: "expense-amount", label: t.amountLabel },
  { id: "expense-description", label: t.expenses.description },
];

function warningTitle(code: string | undefined): string {
  return code && code in t.lowBalance && code !== "generic"
    ? t.lowBalance[code as LowBalanceCode]
    : t.lowBalance.generic;
}

export function ExpensesTab({
  accounts,
  onChanged,
}: {
  accounts: Account[];
  onChanged: () => void;
}) {
  const owner = useOwner();
  const { toast } = useToast();
  const [categories, setCategories] = useState<Category[]>([]);
  const [account, setAccount] = useState("shop");
  const [categoryId, setCategoryId] = useState("");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recent, setRecent] = useState<LedgerItem[]>([]);
  const [recentLoading, setRecentLoading] = useState(true);
  const [recentError, setRecentError] = useState("");
  const [tick, setTick] = useState(0);
  const form = useFormValidation();

  const loadCategories = useCallback(async () => {
    try {
      const rows = await api<Category[]>("/accounts/expense-categories");
      setCategories(rows);
      setCategoryId((current) =>
        current === "" && rows[0] ? String(rows[0].id) : current,
      );
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setRecentLoading(true);
      setRecentError("");
      try {
        const get = (kind: string) =>
          api<Ledger>(
            `/accounts/${account}/transactions?page=1&pageSize=${RECENT}&kind=${kind}`,
          );
        const [expenses, salaries] = await Promise.all([
          get("expense"),
          get("salary"),
        ]);
        const merged = [...expenses.items, ...salaries.items]
          .sort((a, b) =>
            a.at === b.at ? b.id - a.id : a.at < b.at ? 1 : -1,
          )
          .slice(0, RECENT);
        if (!cancelled) setRecent(merged);
      } catch (e) {
        if (!cancelled) setRecentError(errorText(e));
      } finally {
        if (!cancelled) setRecentLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [account, tick]);

  async function submit() {
    if (busy) return;
    const piasters = parseEgp(amount);
    const local: FormError[] = [];
    if (!categoryId)
      local.push({
        fieldId: "expense-category",
        label: t.expenses.category,
        message: t.expenses.categoryRequired,
      });
    if (piasters === null || piasters <= 0)
      local.push({
        fieldId: "expense-amount",
        label: t.amountLabel,
        message: t.invalidAmount,
      });
    if (form.validate(SPECS, null, {}, local).length) {
      form.focusFirst();
      return;
    }
    if (piasters === null || piasters <= 0) return;
    setBusy(true);
    setError("");
    try {
      const res = await owner.run(() =>
        api<{
          id: number;
          balance: number;
          warning?: { code?: string; message_ar?: string } | null;
        }>("/accounts/expenses", {
          method: "POST",
          body: {
            account,
            category_id: Number(categoryId),
            amount: piasters,
            description: description.trim() || undefined,
          },
        }),
      );
      // Low balance is advisory only; the expense was saved.
      if (res.warning)
        toast({
          kind: "warning",
          title: warningTitle(res.warning.code),
          message: res.warning.message_ar || warningTitle(res.warning.code),
        });
      toast({
        kind: "success",
        title: t.expenses.saved,
        message: `${t.balanceNow}: ${moneyText(res.balance)}`,
      });
      setAmount("");
      setDescription("");
      setTick((n) => n + 1);
      onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <h2 className="text-lg font-bold text-slate-900">{t.expenses.add}</h2>
          <ErrorSummary form={form} />
          <div className="grid gap-3 md:grid-cols-4">
            <FormField id="expense-account" label={t.expenses.account} form={form}>
              <Select
                value={account}
                onChange={(event) => setAccount(event.target.value)}
              >
                {(accounts.length
                  ? accounts
                  : [{ code: "shop", name: "—", balance: 0 }]
                ).map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField id="expense-category" label={t.expenses.category} form={form}>
              <Select
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField id="expense-amount" label={t.amountLabel} form={form}>
              <Input
                inputMode="decimal"
                placeholder="0.00"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </FormField>
            <FormField id="expense-description" label={t.expenses.description} form={form}>
              <Input
                maxLength={300}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </FormField>
          </div>
          {error && <ErrorBox>{error}</ErrorBox>}
          <Button type="submit" disabled={busy}>
            {busy ? ar.common.loading : t.expenses.submit}
          </Button>
        </form>
      </Card>

      <RecurringExpensesManager accounts={accounts} onChanged={onChanged} />

      <Card>
        <h2 className="mb-4 text-lg font-bold text-slate-900">
          {t.expenses.recent}
        </h2>
        {recentError && (
          <div className="mb-4">
            <ErrorBox>{recentError}</ErrorBox>
          </div>
        )}
        <div className={recentLoading ? "opacity-60 transition" : "transition"}>
          <Table>
            <thead>
              <tr>
                {[
                  t.cashbox.cols.at,
                  t.expenses.category,
                  t.cashbox.cols.description,
                  t.amountLabel,
                ].map((label) => (
                  <th key={label} className="px-4 py-3">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {recent.length === 0 && !recentLoading && (
                <EmptyRow cols={4}>{t.expenses.empty}</EmptyRow>
              )}
              {recent.map((row) => (
                <tr key={row.id} className="border-t border-slate-100">
                  <td className="whitespace-nowrap px-4 py-3">
                    <span dir="ltr">{formatDateTime(row.at)}</span>
                  </td>
                  <td className="px-4 py-3">
                    <Badge>{row.expense_category ?? kindLabel(row.kind)}</Badge>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    {row.description ?? "—"}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <Money value={row.amount} tone="out" />
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      </Card>
    </div>
  );
}
