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
  const [code, setCode] = useState("shop");
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [data, setData] = useState<Ledger | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [adjusting, setAdjusting] = useState(false);

  useEffect(() => {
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

  function changeFilters(next: Filters) {
    setFilters(next);
    setPage(1);
  }
  function selectAccount(next: string) {
    setCode(next);
    setPage(1);
  }
  const current = accounts.find((a) => a.code === code);
  const hasFilters = filters.kind !== "" || filters.from !== "" || filters.to !== "";

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        {accounts.length === 0 && (
          <p className="text-slate-500">{ar.common.loading}</p>
        )}
        {accounts.map((a) => (
          <button
            key={a.code}
            type="button"
            aria-pressed={a.code === code}
            onClick={() => selectAccount(a.code)}
            className={`rounded-[20px] border bg-white p-5 text-start shadow-sm transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${a.code === code ? "border-brand ring-2 ring-brand/20" : "border-slate-200 hover:border-slate-300"}`}
          >
            <div className="text-sm font-semibold text-slate-500 flex items-center gap-2">
              {(a.type === "wallet" || a.type === "instapay") && (
                <WalletIcon brand={a.brand ?? null} />
              )}
              {a.name}
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">
              <Money value={a.balance} tone="auto" />
            </div>
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-slate-900">
          {t.cashbox.ledger} {current ? `— ${current.name}` : ""}
        </h2>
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

      {adjusting && current && (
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
