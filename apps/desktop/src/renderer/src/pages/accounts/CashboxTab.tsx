import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { api, ApiRequestError } from "../../lib/api";
import { ar } from "../../lib/ar";
import { useOwner } from "../../lib/useOwner";
import { useToast } from "../../components/Toast";
import { Button, Card, Field, Input, Select, Table } from "../../components/ui";
import { ErrorSummary } from "../../components/forms/ErrorSummary";
import { FormField } from "../../components/forms/FormField";
import { serverErrorsToFormErrors } from "../../components/forms/serverErrors";
import { useFormValidation, type FieldSpec, type FormError } from "../../components/forms/useFormValidation";
import {
  BalanceArrow,
  Badge,
  EmptyRow,
  ErrorBox,
  Money,
  Pager,
  cairoDay,
  errorText,
  formatDateTime,
  kindLabel,
  moneyText,
  parseEgp,
  type Account,
  type Ledger,
  type LedgerItem,
} from "./shared";
import { WalletIcon } from "../../components/WalletIcon";
import { RecurringExpensesPanel } from "./RecurringExpensesPanel";

const t = ar.accounts;
const PAGE_SIZE = 25;

type Filters = { kind: string; from: string; to: string };
const NO_FILTERS: Filters = { kind: "", from: "", to: "" };

type GroupKey = "shop" | "repair" | "wallets" | "services" | "main";
type CashGroup = { key: GroupKey; title: string; accounts: Account[] };
type ActivityItem = {
  id: number;
  at: string;
  account_code: string;
  account_name: string;
  direction: "in" | "out";
  amount: number;
  kind: string;
  description: string | null;
  expense_category: string | null;
};
type SupplierDebt = {
  id: number;
  name: string;
  remaining: number;
  oldest_invoice_date: string | null;
};

/** One group per view; balances are summed here from GET /accounts, never stored. */
export function groupAccounts(accounts: Account[]): CashGroup[] {
  const coded = (code: string) => accounts.filter((a) => a.code === code);
  const wallets = accounts.filter(
    (a) => a.is_active !== false && a.type !== "cash" && a.is_service !== true,
  );
  const seen = new Set<string>();
  const services = accounts.filter((a) => {
    if (a.code !== "services" && a.is_service !== true) return false;
    if (seen.has(a.code)) return false;
    seen.add(a.code);
    return true;
  });
  return [
    { key: "shop", title: t.cashbox.groups.shop, accounts: coded("shop") },
    { key: "repair", title: t.cashbox.groups.repair, accounts: coded("repair") },
    { key: "wallets", title: t.cashbox.groups.wallets, accounts: wallets },
    { key: "services", title: t.cashbox.groups.services, accounts: services },
    { key: "main", title: t.cashbox.groups.main, accounts: coded("main") },
  ];
}

const sumOf = (accounts: Account[]) => accounts.reduce((sum, a) => sum + a.balance, 0);

function rowText(row: { description?: string | null; expense_category?: string | null }): string {
  const category = row.expense_category ?? null;
  const description = row.description ?? null;
  if (category && description && category !== description)
    return `${category} — ${description}`;
  return category ?? description ?? "—";
}

function mergeActivity(current: ActivityItem[], incoming: ActivityItem[]): ActivityItem[] {
  const known = new Set(current.map((r) => r.id));
  const fresh = incoming.filter((r) => !known.has(r.id));
  if (fresh.length === 0) return current;
  return [...fresh, ...current].sort((a, b) => b.id - a.id).slice(0, PAGE_SIZE);
}

function withinFilters(row: ActivityItem, filters: Filters): boolean {
  if (filters.kind && row.kind !== filters.kind) return false;
  const day = cairoDay(row.at);
  if (filters.from && day < filters.from) return false;
  if (filters.to && day > filters.to) return false;
  return true;
}

export function CashboxTab({
  accounts,
  onChanged,
  onOpenSuppliers,
}: {
  accounts: Account[];
  onChanged: () => void;
  onOpenSuppliers?: (supplierId?: number) => void;
}) {
  const [groupKey, setGroupKey] = useState<GroupKey | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [data, setData] = useState<Ledger | null>(null);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [pollError, setPollError] = useState("");
  const [debts, setDebts] = useState<SupplierDebt[]>([]);
  const [tick, setTick] = useState(0);
  const [adjusting, setAdjusting] = useState(false);
  const [depositing, setDepositing] = useState(false);
  const owner = useOwner();
  const activityRef = useRef<ActivityItem[]>([]);
  activityRef.current = activity;

  const groups = useMemo(() => groupAccounts(accounts), [accounts]);
  const group = groups.find((g) => g.key === groupKey) ?? null;
  const current = accounts.find((a) => a.code === code) ?? null;
  const hasFilters = filters.kind !== "" || filters.from !== "" || filters.to !== "";
  const dateFiltered = filters.from !== "" || filters.to !== "";
  const canPoll = !code && page === 1 && !dateFiltered;
  const selectedKey = code
    ? (groups.find((g) => g.accounts.some((a) => a.code === code))?.key ?? code)
    : groupKey;

  useEffect(() => {
    if (!code) {
      setData(null);
      setLoading(false);
      setError("");
      return;
    }
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError("");
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: String(PAGE_SIZE),
      });
      if (filters.kind) qs.set("kind", filters.kind);
      if (filters.from) qs.set("from", filters.from);
      if (filters.to) qs.set("to", filters.to);
      try {
        const result = await api<Ledger>(`/accounts/${code}/transactions?${qs}`);
        if (!cancelled) setData(result);
      } catch (e) {
        if (!cancelled) setError(errorText(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, page, filters, tick]);

  const loadActivity = useCallback(async () => {
    if (code) {
      setActivity([]);
      return;
    }
    try {
      const res = await api<{ items: ActivityItem[] }>(
        `/accounts/activity?limit=${PAGE_SIZE}`,
      );
      setActivity(res.items);
      setPollError("");
    } catch (e) {
      // Keep the rows already on screen; this is an inline notice, never a toast.
      setPollError(errorText(e));
    }
  }, [code]);

  useEffect(() => {
    void loadActivity();
  }, [loadActivity, tick]);

  useEffect(() => {
    if (!canPoll) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      const afterId = activityRef.current[0]?.id ?? 0;
      if (!afterId) return;
      void (async () => {
        try {
          const res = await api<{ items: ActivityItem[] }>(
            `/accounts/activity?limit=${PAGE_SIZE}&after_id=${afterId}`,
          );
          if (res.items.length) setActivity((prev) => mergeActivity(prev, res.items));
          setPollError("");
        } catch (e) {
          setPollError(errorText(e));
        }
      })();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [canPoll]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const rows = await api<SupplierDebt[]>("/suppliers/debts");
        if (!cancelled) setDebts(rows);
      } catch {
        if (!cancelled) setDebts([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tick]);

  function resetLedger() {
    setPage(1);
    setFilters(NO_FILTERS);
    setData(null);
    setPollError("");
    setError("");
    setAdjusting(false);
    setDepositing(false);
  }
  function openGroup(next: CashGroup) {
    setGroupKey(next.key);
    setCode(next.accounts.length === 1 ? (next.accounts[0]?.code ?? null) : null);
    resetLedger();
  }
  function toggleGroup(next: CashGroup) {
    if (selectedKey === next.key) clearFilter();
    else openGroup(next);
  }
  function chooseAccount(next: Account) {
    setCode(next.code);
    resetLedger();
  }
  function clearFilter() {
    setGroupKey(null);
    setCode(null);
    resetLedger();
  }
  function changeFilters(next: Filters) {
    setFilters(next);
    setPage(1);
  }

  if (accounts.length === 0)
    return <p className="text-slate-500">{ar.common.loading}</p>;

  const canDeposit =
    current !== null &&
    (current.code === "shop" ||
      current.code === "repair" ||
      (current.code === "services" && owner.active));
  const visibleActivity = activity.filter((r) => withinFilters(r, filters));

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {groups.map((g) =>
          g.key === "main" ? (
            <CashCard key={g.key} group={g} selected={selectedKey === g.key} big onSelect={() => toggleGroup(g)} />
          ) : null,
        )}
        <div className="grid grid-cols-2 gap-4 sm:col-span-2">
          {(["shop", "repair", "wallets", "services"] as const).map((key) => {
            const g = groups.find((item) => item.key === key);
            return g ? (
              <CashCard
                key={g.key}
                group={g}
                selected={selectedKey === g.key}
                onSelect={() => toggleGroup(g)}
              />
            ) : null;
          })}
        </div>
      </div>

      {group && !code && (
        <Card>
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-slate-900">{group.title}</h2>
            <Button variant="ghost" onClick={clearFilter}>
              {t.cashbox.back}
            </Button>
          </div>
          <div className="space-y-2">
            {group.accounts.map((a) => (
              <button
                key={a.code}
                type="button"
                aria-pressed={a.code === code}
                onClick={() => chooseAccount(a)}
                className="flex w-full items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 text-start transition hover:border-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
              >
                <WalletIcon brand={a.brand ?? null} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-bold text-slate-900">{a.name}</div>
                  <div className="truncate text-xs text-slate-500" dir="ltr">
                    {a.identifier ?? "—"}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {a.holder_name ?? "—"}
                  </div>
                </div>
                <Badge tone={a.is_service ? "amber" : "slate"}>
                  {a.is_service ? t.cashbox.service : t.cashbox.payment}
                </Badge>
                <div className="flex items-center gap-2 text-base font-bold">
                  <Money value={a.balance} tone="auto" />
                  <BalanceArrow value={a.balance} />
                </div>
              </button>
            ))}
            {group.accounts.length === 0 && (
              <EmptyRow cols={1}>{t.cashbox.empty}</EmptyRow>
            )}
          </div>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <DebtsPanel debts={debts} onOpenSuppliers={onOpenSuppliers} />
        <Card>
          <h2 className="text-lg font-bold text-slate-900">{t.cashbox.recurringTitle}</h2>
          <div className="mt-2">
            <RecurringExpensesPanel
              accounts={accounts}
              onChanged={() => {
                setTick((n) => n + 1);
                onChanged();
              }}
            />
          </div>
        </Card>
      </div>

      {current && depositing && canDeposit && (
        <DepositForm
          code={current.code}
          balance={current.balance}
          onClose={() => setDepositing(false)}
          onSaved={() => {
            setDepositing(false);
            setTick((n) => n + 1);
            onChanged();
          }}
        />
      )}
      {current && adjusting && (
        <AdjustmentForm
          account={current}
          onClose={() => setAdjusting(false)}
          onSaved={() => {
            setAdjusting(false);
            setTick((n) => n + 1);
            onChanged();
          }}
        />
      )}

      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={!code}
              onClick={clearFilter}
              className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:border-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            >
              {t.cashbox.allAccounts}
            </button>
            {current && <Badge tone="slate">{current.name}</Badge>}
            {!code && <Badge tone="green">{t.cashbox.live}</Badge>}
          </div>
          {current && (
            <div className="flex flex-wrap gap-2">
              {canDeposit && (
                <Button variant="ghost" onClick={() => setDepositing((v) => !v)}>
                  {depositing ? ar.common.close : t.closing.depositTitle}
                </Button>
              )}
              <Button variant="ghost" onClick={() => setAdjusting((v) => !v)}>
                {adjusting ? (
                  <X className="ml-2 h-4 w-4" aria-hidden="true" />
                ) : (
                  <Plus className="ml-2 h-4 w-4" aria-hidden="true" />
                )}
                {adjusting ? ar.common.close : t.cashbox.adjust}
              </Button>
            </div>
          )}
        </div>

        <div className="mb-4 grid items-end gap-3 sm:grid-cols-4">
          <Field label={t.cashbox.filterKind}>
            <Select
              value={filters.kind}
              onChange={(event) => changeFilters({ ...filters, kind: event.target.value })}
            >
              <option value="">{t.cashbox.allKinds}</option>
              {Object.entries(t.kinds).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t.cashbox.from}>
            <Input
              type="date"
              value={filters.from}
              onChange={(event) => changeFilters({ ...filters, from: event.target.value })}
            />
          </Field>
          <Field label={t.cashbox.to}>
            <Input
              type="date"
              value={filters.to}
              onChange={(event) => changeFilters({ ...filters, to: event.target.value })}
            />
          </Field>
          <Button variant="ghost" disabled={!hasFilters} onClick={() => changeFilters(NO_FILTERS)}>
            {t.cashbox.clear}
          </Button>
        </div>

        {error && (
          <div className="mb-4">
            <ErrorBox>{error}</ErrorBox>
          </div>
        )}
        {pollError && (
          <p role="status" className="mb-3 text-sm text-amber-700">
            {pollError}
          </p>
        )}
        <div className={loading ? "opacity-60 transition" : "transition"}>
          <Table>
            <thead>
              <tr>
                {(code
                  ? [
                      t.cashbox.cols.at,
                      t.cashbox.cols.kind,
                      t.cashbox.cols.description,
                      t.cashbox.cols.in,
                      t.cashbox.cols.out,
                      t.cashbox.cols.balance,
                    ]
                  : [
                      t.cashbox.cols.at,
                      t.cashbox.groups.shop,
                      t.cashbox.cols.kind,
                      t.cashbox.cols.description,
                      t.cashbox.cols.in,
                      t.cashbox.cols.out,
                    ]
                ).map((label) => (
                  <th key={label} className="px-4 py-3">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {code ? (
                <>
                  {data && data.items.length === 0 && !loading && (
                    <EmptyRow cols={6}>{t.cashbox.empty}</EmptyRow>
                  )}
                  {!data && loading && <EmptyRow cols={6}>{ar.common.loading}</EmptyRow>}
                  {data?.items.map((row) => (
                    <tr key={row.id} className="border-t border-slate-100">
                      <td className="whitespace-nowrap px-4 py-3">
                        <span dir="ltr">{formatDateTime(row.at)}</span>
                      </td>
                      <td className="px-4 py-3">
                        <Badge>{kindLabel(row.kind)}</Badge>
                      </td>
                      <td className="px-4 py-3 text-slate-700">{rowText(row)}</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {row.direction === "in" ? <Money value={row.amount} tone="in" /> : "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {row.direction === "out" ? <Money value={row.amount} tone="out" /> : "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-semibold">
                        <Money value={row.balance_after} />
                      </td>
                    </tr>
                  ))}
                </>
              ) : (
                <>
                  {visibleActivity.length === 0 && (
                    <EmptyRow cols={6}>{t.cashbox.empty}</EmptyRow>
                  )}
                  {visibleActivity.map((row) => (
                    <tr key={row.id} className="border-t border-slate-100">
                      <td className="whitespace-nowrap px-4 py-3">
                        <span dir="ltr">{formatDateTime(row.at)}</span>
                      </td>
                      <td className="px-4 py-3 font-semibold">{row.account_name}</td>
                      <td className="px-4 py-3">
                        <Badge>{kindLabel(row.kind)}</Badge>
                      </td>
                      <td className="px-4 py-3 text-slate-700">{rowText(row)}</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {row.direction === "in" ? <Money value={row.amount} tone="in" /> : "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {row.direction === "out" ? <Money value={row.amount} tone="out" /> : "—"}
                      </td>
                    </tr>
                  ))}
                </>
              )}
            </tbody>
          </Table>
        </div>
        {code && data && (
          <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />
        )}
      </Card>
    </div>
  );
}

function CashCard({
  group,
  selected,
  big = false,
  onSelect,
}: {
  group: CashGroup;
  selected: boolean;
  big?: boolean;
  onSelect: () => void;
}) {
  const total = sumOf(group.accounts);
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={`rounded-[20px] border bg-white p-5 text-start shadow-sm transition hover:border-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${
        selected ? "border-brand ring-2 ring-brand/20" : "border-slate-200"
      } ${big ? "sm:row-span-2" : ""}`}
    >
      <span className="block text-sm font-semibold text-slate-500">{group.title}</span>
      <span className={`mt-2 flex items-center gap-2 font-bold ${big ? "text-3xl" : "text-xl"}`}>
        <Money value={total} tone="auto" />
        <BalanceArrow value={total} large={big} />
      </span>
    </button>
  );
}

function DebtsPanel({
  debts,
  onOpenSuppliers,
}: {
  debts: SupplierDebt[];
  onOpenSuppliers?: (supplierId?: number) => void;
}) {
  const total = debts.reduce((sum, d) => sum + d.remaining, 0);
  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-slate-900">{t.cashbox.debtsTitle}</h2>
        {debts.length > 0 && (
          <button
            type="button"
            className="text-sm font-semibold text-brand underline underline-offset-4"
            onClick={() => onOpenSuppliers?.()}
          >
            {t.cashbox.allSuppliers}
          </button>
        )}
      </div>
      {debts.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">{t.cashbox.debtsEmpty}</p>
      ) : (
        <>
          <div className="mt-3 text-2xl font-bold">
            <Money value={total} tone="out" />
          </div>
          <div className="mt-3 space-y-2">
            {debts.slice(0, 3).map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => onOpenSuppliers?.(d.id)}
                className="flex w-full items-center justify-between gap-3 rounded-xl bg-slate-50 p-3 text-start hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold text-slate-800">{d.name}</span>
                  {d.oldest_invoice_date && (
                    <span className="block text-xs text-slate-500" dir="ltr">
                      {t.cashbox.oldestInvoice}: {d.oldest_invoice_date}
                    </span>
                  )}
                </span>
                <Money value={d.remaining} tone="out" />
              </button>
            ))}
          </div>
        </>
      )}
    </Card>
  );
}

function DepositForm({
  code,
  balance,
  onClose,
  onSaved,
}: {
  code: string;
  balance: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const owner = useOwner();
  const { toast } = useToast();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const busyRef = useRef(false);
  const form = useFormValidation();

  const amountId = `deposit-amount-${code}`;
  const noteId = `deposit-note-${code}`;
  const specs: FieldSpec[] = [
    { id: amountId, label: t.closing.depositAmount, path: "amount" },
    { id: noteId, label: t.closing.depositNote, path: "note" },
  ];
  const piasters = parseEgp(amount);

  function showServerError(e: unknown) {
    if (e instanceof ApiRequestError && e.fields?.length) {
      form.setErrors(serverErrorsToFormErrors(e, specs));
      form.focusFirst();
    } else setError(errorText(e));
  }

  async function submit() {
    if (busyRef.current) return;
    const local: FormError[] = [];
    if (piasters === null || piasters <= 0)
      local.push({ fieldId: amountId, label: t.closing.depositAmount, message: t.closing.depositInvalidAmount });
    else if (piasters > balance)
      local.push({ fieldId: amountId, label: t.closing.depositAmount, message: t.closing.depositExceeds });
    const errs = form.validate(specs, null, {}, local);
    if (errs.length) {
      form.focusFirst();
      return;
    }
    if (piasters === null) return;

    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const url = code === "services" ? "/accounts/owner/deposits" : "/accounts/deposits";
      const body = { from: code, amount: piasters, note: note.trim() || undefined };
      const request = () =>
        api<{ number: number }>(url, {
          method: "POST",
          body,
        });
      const res = code === "services" ? await owner.run(request) : await request();
      toast({
        kind: "success",
        title: `${t.closing.depositSaved} — ${t.closing.receiptNumber} ${res.number}`,
        message: "",
      });
      onSaved();
    } catch (e) {
      showServerError(e);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <Card>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h3 className="font-bold text-slate-900">{t.closing.depositTitle}</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <span className="block text-[13px] font-semibold text-slate-600">{t.closing.depositFrom}</span>
            <Input readOnly dir="ltr" value={code} />
          </div>
          <FormField id={amountId} label={t.closing.depositAmount} form={form}>
            <Input
              inputMode="decimal"
              placeholder="0.00"
              dir="ltr"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </FormField>
        </div>
        <FormField id={noteId} label={t.closing.depositNote} form={form}>
          <Input maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} />
        </FormField>
        {error && <ErrorBox>{error}</ErrorBox>}
        <ErrorSummary form={form} />
        <div className="flex gap-2">
          <Button type="submit" disabled={busy}>
            {busy ? ar.common.loading : t.closing.depositSubmit}
          </Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            {ar.common.cancel}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function AdjustmentForm({
  account,
  onClose,
  onSaved,
}: {
  account: Account;
  onClose: () => void;
  onSaved: () => void;
}) {
  const owner = useOwner();
  const { toast } = useToast();
  const [direction, setDirection] = useState<"in" | "out">("in");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const piasters = parseEgp(amount);

  async function submit() {
    if (busy) return;
    if (piasters === null || piasters <= 0) {
      setError(t.invalidAmount);
      return;
    }
    if (reason.trim().length < 3) {
      setError(t.cashbox.reasonRequired);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await owner.run(() =>
        api<{ id: number; balance: number }>("/accounts/adjustments", {
          method: "POST",
          body: {
            account: account.code,
            direction,
            amount: piasters,
            reason: reason.trim(),
          },
        }),
      );
      toast({
        kind: "success",
        title: t.cashbox.adjustSaved,
        message: `${t.balanceNow}: ${moneyText(res.balance)}`,
      });
      onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h3 className="font-bold text-slate-900">
          {t.cashbox.adjustTitle} — {account.name}
        </h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t.cashbox.direction}>
            <Select
              value={direction}
              onChange={(event) =>
                setDirection(event.target.value === "out" ? "out" : "in")
              }
            >
              <option value="in">{t.cashbox.directionIn}</option>
              <option value="out">{t.cashbox.directionOut}</option>
            </Select>
          </Field>
          <Field label={t.amountLabel}>
            <Input
              inputMode="decimal"
              placeholder="0.00"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </Field>
          <Field label={t.cashbox.reason}>
            <Input
              maxLength={300}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
        </div>
        {error && <ErrorBox>{error}</ErrorBox>}
        <div className="flex gap-2">
          <Button type="submit" disabled={busy}>
            {busy ? ar.common.loading : t.cashbox.adjustSubmit}
          </Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            {ar.common.cancel}
          </Button>
        </div>
      </form>
    </Card>
  );
}
