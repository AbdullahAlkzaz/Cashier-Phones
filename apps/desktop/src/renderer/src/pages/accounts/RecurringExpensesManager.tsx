import { useCallback, useEffect, useRef, useState } from "react";
import type { RecurringPeriod } from "@cashier/shared";
import { api } from "../../lib/api";
import { ar } from "../../lib/ar";
import { usePermissions } from "../../lib/usePermissions";
import { useToast } from "../../components/Toast";
import { Button, Card, Input, Select, Table, formatAmountNumber } from "../../components/ui";
import { ErrorSummary } from "../../components/forms/ErrorSummary";
import { FormField } from "../../components/forms/FormField";
import { useFormValidation, type FieldSpec, type FormError } from "../../components/forms/useFormValidation";
import {
  Badge,
  EmptyRow,
  ErrorBox,
  errorText,
  moneyText,
  parseEgp,
  type Account,
} from "./shared";
import type { RecurringItem } from "./RecurringExpensesPanel";

const t = ar.accounts;
const SPECS: FieldSpec[] = [
  { id: "rec-name", label: t.recurring.name },
  { id: "rec-category", label: t.recurring.category },
  { id: "rec-amount", label: t.recurring.amount },
  { id: "rec-period", label: t.recurring.period },
  { id: "rec-due-day", label: t.recurring.dueDay },
  { id: "rec-due-month", label: t.recurring.dueMonth },
  { id: "rec-start", label: t.recurring.startDate },
  { id: "rec-remind", label: t.recurring.remind },
  { id: "rec-account", label: t.recurring.defaultAccount },
  { id: "rec-unit", label: t.recurring.unit },
];

type Category = { id: number; name: string; is_recurring: number; affects_profit: number };
const EMPTY = {
  name: "",
  categoryId: "",
  amount: "",
  variable: false,
  period: "monthly" as RecurringPeriod,
  dueDay: "28",
  dueMonth: "",
  startDate: "",
  remind: "3",
  account: "main",
  unit: "shop" as "shop" | "repair",
};

export function RecurringExpensesManager({
  accounts,
  onChanged,
}: {
  accounts: Account[];
  onChanged: () => void;
}) {
  const { can } = usePermissions();
  const canManage = can("action.recurring.manage");
  const { toast } = useToast();
  const [items, setItems] = useState<RecurringItem[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const busy = useRef(false);
  const validation = useFormValidation();

  const orderedAccounts = [...accounts].sort(
    (a, b) => Number(b.code === "main") - Number(a.code === "main"),
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [list, cats] = await Promise.all([
        api<{ items: RecurringItem[] }>("/recurring-expenses"),
        api<Category[]>("/accounts/expense-categories"),
      ]);
      setItems(Array.isArray(list?.items) ? list.items : []);
      setCategories(Array.isArray(cats) ? cats : []);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, tick]);

  function edit(item: RecurringItem) {
    setEditing(item.id);
    setForm({
      name: item.name,
      categoryId: String(item.category_id ?? ""),
      amount: formatAmountNumber(item.amount),
      variable: item.is_variable,
      period: item.period,
      dueDay: String(item.due_day),
      dueMonth: item.due_month ? String(item.due_month) : "",
      startDate: item.start_date,
      remind: String(item.remind_days_before ?? 3),
      account: item.default_account ?? "",
      unit: item.business_unit === "repair" ? "repair" : "shop",
    });
    validation.setErrors([]);
  }

  function reset() {
    setEditing(null);
    setForm(EMPTY);
    validation.setErrors([]);
  }

  async function save() {
    if (busy.current) return;
    const piasters = parseEgp(form.amount);
    const dueDay = Number(form.dueDay);
    const dueMonth = form.dueMonth === "" ? null : Number(form.dueMonth);
    const remind = Number(form.remind);
    const local: FormError[] = [];
    if (form.name.trim().length < 2)
      local.push({ fieldId: "rec-name", label: t.recurring.name, message: t.recurring.nameRequired });
    if (!form.categoryId)
      local.push({ fieldId: "rec-category", label: t.recurring.category, message: t.recurring.categoryRequired });
    if (piasters === null || piasters < 0)
      local.push({ fieldId: "rec-amount", label: t.recurring.amount, message: t.recurring.invalidAmount });
    if (
      !Number.isInteger(dueDay) ||
      (form.period === "weekly" ? dueDay < 0 || dueDay > 6 : dueDay < 1 || dueDay > 28)
    )
      local.push({ fieldId: "rec-due-day", label: t.recurring.dueDay, message: t.recurring.dayInvalid });
    if (
      form.period === "yearly" &&
      (!Number.isInteger(dueMonth) || dueMonth === null || dueMonth < 1 || dueMonth > 12)
    )
      local.push({ fieldId: "rec-due-month", label: t.recurring.dueMonth, message: t.recurring.monthRequired });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.startDate))
      local.push({ fieldId: "rec-start", label: t.recurring.startDate, message: t.recurring.dateInvalid });
    if (!Number.isInteger(remind) || remind < 0 || remind > 30)
      local.push({ fieldId: "rec-remind", label: t.recurring.remind, message: t.recurring.remindInvalid });
    if (validation.validate(SPECS, null, {}, local).length) {
      validation.focusFirst();
      return;
    }

    const body = {
      name: form.name.trim(),
      category_id: Number(form.categoryId),
      amount: piasters,
      is_variable: form.variable,
      period: form.period,
      due_day: dueDay,
      due_month: form.period === "yearly" ? dueMonth : null,
      default_account: form.account || null,
      business_unit: form.unit,
      remind_days_before: remind,
      start_date: form.startDate,
    };
    busy.current = true;
    try {
      await api(
        editing === null ? "/recurring-expenses" : `/recurring-expenses/${editing}`,
        {
          method: editing === null ? "POST" : "PATCH",
          body,
        },
      );
      toast({ kind: "success", title: t.recurring.saved, message: form.name.trim() });
      reset();
      setTick((n) => n + 1);
      onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      busy.current = false;
    }
  }

  async function deactivate(id: number, name: string) {
    try {
      await api(`/recurring-expenses/${id}/deactivate`, { method: "POST", body: {} });
      toast({ kind: "success", title: t.recurring.deactivated, message: name });
      if (editing === id) reset();
      setTick((n) => n + 1);
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <Card>
      <h2 className="mb-4 text-lg font-bold text-slate-900">{t.recurring.manage}</h2>
      {error && (
        <div className="mb-4">
          <ErrorBox>{error}</ErrorBox>
        </div>
      )}
      <div className={loading ? "opacity-60 transition" : "transition"}>
        <Table>
          <thead>
            <tr>
              {[
                t.recurring.name,
                t.recurring.category,
                t.recurring.amount,
                t.recurring.dueDate,
                t.recurring.period,
                t.recurring.actions,
              ].map((label) => (
                <th key={label} className="px-4 py-3">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && !loading && (
              <EmptyRow cols={6}>{t.recurring.empty}</EmptyRow>
            )}
            {items.map((item) => {
              const next = item.periods[0];
              return (
                <tr key={item.id} className="border-t border-slate-100">
                  <td className="px-4 py-3 font-semibold text-slate-800">{item.name}</td>
                  <td className="px-4 py-3">{item.category_name}</td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <span dir="ltr">{moneyText(item.amount)}</span>
                    {item.is_variable && (
                      <span className="mr-2 text-xs text-slate-500">{t.recurring.approximate}</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3" dir="ltr">
                    {next?.due_date ?? "—"}
                  </td>
                  <td className="px-4 py-3">
                    <Badge tone={item.is_active ? "green" : "slate"}>
                      {t.recurring.periods[item.period]} ·{" "}
                      {item.is_active ? t.recurring.active : t.recurring.inactive}
                    </Badge>
                  </td>
                  <td className="px-4 py-3">
                    {canManage ? (
                      <div className="flex gap-2">
                        <Button variant="ghost" className="h-8" onClick={() => edit(item)}>
                          {t.recurring.editAction}
                        </Button>
                        {item.is_active && (
                          <Button
                            variant="ghost"
                            className="h-8"
                            onClick={() => void deactivate(item.id, item.name)}
                          >
                            {t.recurring.deactivate}
                          </Button>
                        )}
                      </div>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </div>

      {canManage && (
        <form
          className="mt-6 space-y-4 border-t border-slate-100 pt-5"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <h3 className="font-bold text-slate-800">
            {editing === null ? t.recurring.add : t.recurring.edit}
          </h3>
        <ErrorSummary form={validation} />
        <div className="grid gap-3 md:grid-cols-3">
          <FormField id="rec-name" label={t.recurring.name} form={validation}>
            <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
          </FormField>
          <FormField id="rec-category" label={t.recurring.category} form={validation}>
            <Select
              value={form.categoryId}
              onChange={(event) => setForm({ ...form, categoryId: event.target.value })}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="rec-amount" label={t.recurring.amount} form={validation}>
            <Input
              inputMode="decimal"
              value={form.amount}
              onChange={(event) => setForm({ ...form, amount: event.target.value })}
            />
          </FormField>
          <FormField id="rec-period" label={t.recurring.period} form={validation}>
            <Select
              value={form.period}
              onChange={(event) => setForm({ ...form, period: event.target.value as RecurringPeriod })}
            >
              {(["weekly", "monthly", "yearly"] as const).map((p) => (
                <option key={p} value={p}>
                  {t.recurring.periods[p]}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="rec-due-day" label={t.recurring.dueDay} form={validation}>
            <Input
              inputMode="numeric"
              value={form.dueDay}
              onChange={(event) => setForm({ ...form, dueDay: event.target.value })}
            />
          </FormField>
          {form.period === "yearly" && (
            <FormField id="rec-due-month" label={t.recurring.dueMonth} form={validation}>
              <Input
                inputMode="numeric"
                value={form.dueMonth}
                onChange={(event) => setForm({ ...form, dueMonth: event.target.value })}
              />
            </FormField>
          )}
          <FormField id="rec-start" label={t.recurring.startDate} form={validation}>
            <Input
              type="date"
              value={form.startDate}
              onChange={(event) => setForm({ ...form, startDate: event.target.value })}
            />
          </FormField>
          <FormField id="rec-remind" label={t.recurring.remind} form={validation}>
            <Input
              inputMode="numeric"
              value={form.remind}
              onChange={(event) => setForm({ ...form, remind: event.target.value })}
            />
          </FormField>
          <FormField id="rec-account" label={t.recurring.defaultAccount} form={validation}>
            <Select
              value={form.account}
              onChange={(event) => setForm({ ...form, account: event.target.value })}
            >
              <option value="">—</option>
              {orderedAccounts.map((a) => (
                <option key={a.code} value={a.code}>
                  {a.name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="rec-unit" label={t.recurring.unit} form={validation}>
            <Select
              value={form.unit}
              onChange={(event) => setForm({ ...form, unit: event.target.value as "shop" | "repair" })}
            >
              <option value="shop">{t.recurring.units.shop}</option>
              <option value="repair">{t.recurring.units.repair}</option>
            </Select>
          </FormField>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={form.variable}
            onChange={(event) => setForm({ ...form, variable: event.target.checked })}
          />
          {t.recurring.variable}
        </label>
          <div className="flex gap-2">
            <Button type="submit">
              {editing === null ? t.recurring.add : t.recurring.edit}
            </Button>
            {editing !== null && (
              <Button type="button" variant="ghost" onClick={reset}>
                {t.recurring.cancel}
              </Button>
            )}
          </div>
        </form>
      )}
    </Card>
  );
}
