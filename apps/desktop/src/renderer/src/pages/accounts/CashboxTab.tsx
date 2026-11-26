import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { api } from "../../lib/api";
import { ar } from "../../lib/ar";
import { useOwner } from "../../lib/useOwner";
import { useToast } from "../../components/Toast";
import { Button, Card, Field, Input, Select, Table } from "../../components/ui";
import {
  Badge,
  EmptyRow,
  ErrorBox,
  Money,
  Pager,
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

const t = ar.accounts;
const PAGE_SIZE = 25;

type Filters = { kind: string; from: string; to: string };
const NO_FILTERS: Filters = { kind: "", from: "", to: "" };

type GroupKey = "shop" | "repair" | "wallets" | "services" | "main";
type CashGroup = { key: GroupKey; title: string; accounts: Account[] };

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

function rowText(row: LedgerItem): string {
  const category = row.expense_category;
  const description = row.description;
  if (category && description && category !== description)
    return `${category} — ${description}`;
  return category ?? description ?? "—";
}

export function CashboxTab({
  accounts,
  onChanged,
}: {
  accounts: Account[];
  onChanged: () => void;
}) {
  const [groupKey, setGroupKey] = useState<GroupKey | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [data, setData] = useState<Ledger | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [adjusting, setAdjusting] = useState(false);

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

  const groups = groupAccounts(accounts);
  const group = groups.find((g) => g.key === groupKey) ?? null;
  const current = accounts.find((a) => a.code === code) ?? null;
  const hasFilters = filters.kind !== "" || filters.from !== "" || filters.to !== "";

  function resetLedger() {
    setPage(1);
    setFilters(NO_FILTERS);
    setData(null);
    setError("");
    setAdjusting(false);
  }
  function openGroup(next: CashGroup) {
    setGroupKey(next.key);
    setCode(next.accounts.length === 1 ? (next.accounts[0]?.code ?? null) : null);
    resetLedger();
  }
  function chooseAccount(next: Account) {
    setCode(next.code);
    resetLedger();
  }
  function back() {
    if (code && group && group.accounts.length > 1) setCode(null);
    else {
      setGroupKey(null);
      setCode(null);
    }
    resetLedger();
  }
  function changeFilters(next: Filters) {
    setFilters(next);
    setPage(1);
  }

  if (accounts.length === 0)
    return <p className="text-slate-500">{ar.common.loading}</p>;

  if (!groupKey)
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        {groups.map((g) => (
          <button
            key={g.key}
            type="button"
            aria-pressed={g.key === groupKey}
            onClick={() => openGroup(g)}
            className="rounded-[20px] border border-slate-200 bg-white p-5 text-start shadow-sm transition hover:border-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-500">{g.title}</span>
              {g.accounts.length > 1 && (
                <span className="text-xs font-semibold text-slate-500">
                  <span dir="ltr">{g.accounts.length}</span> {t.cashbox.count}
                </span>
              )}
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">
              <Money value={sumOf(g.accounts)} tone="auto" />
            </div>
          </button>
        ))}
      </div>
    );

  if (group && !code)
    return (
      <Card>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">{group.title}</h2>
          <Button variant="ghost" onClick={back}>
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
              <div className="text-base font-bold">
                <Money value={a.balance} tone="auto" />
              </div>
            </button>
          ))}
        </div>
      </Card>
    );

  if (!current) return <p className="text-slate-500">{ar.common.loading}</p>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" onClick={back}>
          {t.cashbox.back}
        </Button>
        <Button
          variant="ghost"
          onClick={() => setAdjusting((v) => !v)}
          disabled={!current}
        >
          {adjusting ? (
            <X className="ml-2 h-4 w-4" aria-hidden="true" />
          ) : (
            <Plus className="ml-2 h-4 w-4" aria-hidden="true" />
          )}
          {adjusting ? ar.common.close : t.cashbox.adjust}
        </Button>
      </div>

      <h2 className="text-lg font-bold text-slate-900">
        {t.cashbox.ledger} {`— ${current.name}`}
      </h2>

      {adjusting && (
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
        <div className="mb-4 grid items-end gap-3 sm:grid-cols-4">
          <Field label={t.cashbox.filterKind}>
            <Select
              value={filters.kind}
              onChange={(event) =>
                changeFilters({ ...filters, kind: event.target.value })
              }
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
              onChange={(event) =>
                changeFilters({ ...filters, from: event.target.value })
              }
            />
          </Field>
          <Field label={t.cashbox.to}>
            <Input
              type="date"
              value={filters.to}
              onChange={(event) =>
                changeFilters({ ...filters, to: event.target.value })
              }
            />
          </Field>
          <Button
            variant="ghost"
            disabled={!hasFilters}
            onClick={() => changeFilters(NO_FILTERS)}
          >
            {t.cashbox.clear}
          </Button>
        </div>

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
                  t.cashbox.cols.at,
                  t.cashbox.cols.kind,
                  t.cashbox.cols.description,
                  t.cashbox.cols.in,
                  t.cashbox.cols.out,
                  t.cashbox.cols.balance,
                ].map((label) => (
                  <th key={label} className="px-4 py-3">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data && data.items.length === 0 && !loading && (
                <EmptyRow cols={6}>{t.cashbox.empty}</EmptyRow>
              )}
              {!data && loading && (
                <EmptyRow cols={6}>{ar.common.loading}</EmptyRow>
              )}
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
                    {row.direction === "in" ? (
                      <Money value={row.amount} tone="in" />
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    {row.direction === "out" ? (
                      <Money value={row.amount} tone="out" />
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 font-semibold">
                    <Money value={row.balance_after} />
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
        {data && (
          <Pager
            page={page}
            pageSize={PAGE_SIZE}
            total={data.total}
            onPage={setPage}
          />
        )}
      </Card>
    </div>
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
