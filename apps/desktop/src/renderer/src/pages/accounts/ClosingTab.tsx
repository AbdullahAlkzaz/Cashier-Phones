import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiRequestError } from "../../lib/api";
import { ar } from "../../lib/ar";
import { usePermissions } from "../../lib/usePermissions";
import { useToast } from "../../components/Toast";
import { Button, Card, Input } from "../../components/ui";
import { CashCounter, type CashCount } from "../../components/CashCounter";
import { ErrorSummary } from "../../components/forms/ErrorSummary";
import { FormField } from "../../components/forms/FormField";
import { serverErrorsToFormErrors } from "../../components/forms/serverErrors";
import { useFormValidation, type FieldSpec, type FormError } from "../../components/forms/useFormValidation";
import {
  Badge,
  ErrorBox,
  Money,
  ResultBadge,
  Stat,
  errorText,
  formatDateTime,
  moneyText,
  parseEgp,
  type ClosingView,
} from "./shared";
import { formatAmountNumber } from "../../components/ui";

const t = ar.accounts;
type AccountType = "cash" | "wallet" | "instapay";

type DaySummary = {
  opening_balance: number;
  total_in: number;
  total_out: number;
};
type StatusAccount = {
  code: string;
  name: string;
  type?: AccountType;
  identifier?: string | null;
  closed: boolean;
  last_tx_id?: number;
  closing: ClosingView | null;
  expected_cash?: number;
  day?: DaySummary;
};
type ServiceAccount = {
  code: string;
  name: string;
  type?: AccountType;
  identifier?: string | null;
  closed: boolean;
};
type MainStatus = {
  code: string;
  name: string;
  balance: number;
  is_first: boolean;
  last_counted_at: string | null;
  deposits_since_count: { count: number; total: number };
};
type DepositSlip = {
  number: number;
  from: string;
  amount: number;
  note: string | null;
  created_at: string;
};
type Status = {
  date: string;
  accounts: StatusAccount[];
  service?: { accounts: ServiceAccount[]; closed: boolean };
  main?: MainStatus;
  deposits?: DepositSlip[];
};

/** Integer piasters -> plain EGP input text (no thousands separator, no currency label). */
const egpInput = (piasters: number) => formatAmountNumber(piasters, "western", false);
const isCashAccount = (type: AccountType | undefined) => type === "cash" || type === undefined;

export function ClosingTab({ onChanged }: { onChanged: () => void }) {
  const { can, isOwner } = usePermissions();
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setStatus(await api<Status>("/accounts/closing/today"));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  // Re-load when the session changes: the owner also receives the expected amount.
  useEffect(() => {
    void load();
  }, [load, isOwner]);

  if (!status && loading)
    return <p className="text-slate-500">{ar.common.loading}</p>;
  if (!status)
    return (
      <Card>
        <div className="space-y-3">
          {error && <ErrorBox>{error}</ErrorBox>}
          <Button onClick={() => void load()}>{ar.common.retry}</Button>
        </div>
      </Card>
    );
  const done = () => {
    void load();
    onChanged();
  };
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">
        {t.closing.today}: <span dir="ltr">{status.date}</span>
      </p>
      {error && <ErrorBox>{error}</ErrorBox>}
      <div className="grid gap-6 lg:grid-cols-2">
        {status.accounts.map((acc) => (
          <ClosingCard key={acc.code} acc={acc} isOwner={isOwner} onDone={done} />
        ))}
      </div>
      {status.service && status.service.accounts.length > 0 && (
        <ServiceClosingCard service={status.service} onDone={done} />
      )}
      {isOwner && status.main && <MainSafeCard main={status.main} onDone={done} />}
      {can("action.deposit.view") && status.deposits && <DepositReceipts deposits={status.deposits} />}
    </div>
  );
}

function ClosingCard({
  acc,
  isOwner,
  onDone,
}: {
  acc: StatusAccount;
  isOwner: boolean;
  onDone: () => void;
}) {
  const { can } = usePermissions();
  const { toast } = useToast();
  const isCash = isCashAccount(acc.type);
  const canCount = can("action.closing.count");
  const canReopen = can("action.closing.reopen");
  const [actual, setActual] = useState("");
  const [reason, setReason] = useState("");
  const [denominations, setDenominations] = useState<CashCount["denominations"]>(null);
  const [countedTotal, setCountedTotal] = useState<number | null>(null);
  const [countInvalid, setCountInvalid] = useState(false);
  const [mode, setMode] = useState<"notes" | "direct">(isCash ? "notes" : "direct");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reopening, setReopening] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [reopenBusy, setReopenBusy] = useState(false);
  const busyRef = useRef(false);
  const reopenBusyRef = useRef(false);
  const form = useFormValidation();
  const reopenForm = useFormValidation();

  const actualId = `closing-actual-${acc.code}`;
  const reasonId = `closing-reason-${acc.code}`;
  const reopenId = `closing-reopen-${acc.code}`;
  const specs: FieldSpec[] = [
    { id: actualId, label: isCash ? t.closing.actualLabel : t.closing.walletActualLabel, path: "actual_cash" },
    { id: reasonId, label: t.closing.reasonLabel, path: "reason" },
  ];
  const reopenSpecs: FieldSpec[] = [{ id: reopenId, label: t.closing.reopenReason }];
  const amount = isCash && mode === "notes" ? countedTotal : parseEgp(actual);
  const expected = acc.expected_cash;
  const diff = amount !== null && expected !== undefined ? amount - expected : null;
  const amountLabel = isCash ? t.closing.actualLabel : t.closing.walletActualLabel;
  const submitLabel = isCash ? t.closing.submit : t.closing.submitAccount;
  const confirmText = isCash ? t.closing.confirmText : t.closing.confirmTextAccount;
  const reasonMessage = isCash ? t.closing.reasonRequired : t.closing.reasonRequiredAccount;
  const doneTitle = isCash ? t.closing.doneTitle : t.closing.doneTitleAccount;
  const doneBalanced = isCash ? t.closing.doneBalanced : t.closing.doneBalancedAccount;

  function showServerError(e: unknown, fields: FieldSpec[]) {
    if (e instanceof ApiRequestError && e.fields?.length) {
      form.setErrors(serverErrorsToFormErrors(e, fields));
      form.focusFirst();
    } else setError(errorText(e));
  }

  function start(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current || confirming) return;
    const local: FormError[] = [];
    if (amount === null)
      local.push({ fieldId: actualId, label: amountLabel, message: t.closing.invalidAmount });
    else if (isCash && mode === "notes" && countInvalid)
      local.push({ fieldId: actualId, label: amountLabel, message: t.closing.invalidCount });
    else if (expected !== undefined && amount < expected && !reason.trim())
      local.push({ fieldId: reasonId, label: t.closing.reasonLabel, message: reasonMessage });
    const errs = form.validate(specs, null, {}, local);
    if (errs.length) {
      form.focusFirst();
      return;
    }
    setConfirming(true);
  }

  async function submit() {
    if (busyRef.current || amount === null) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const body =
        isCash && mode === "notes"
          ? {
              account: acc.code,
              denominations: denominations ?? { v: 2 as const, counts: { "20000": { packs: 0, loose: 0 }, "10000": { packs: 0, loose: 0 }, "5000": { packs: 0, loose: 0 }, "2000": { packs: 0, loose: 0 }, "1000": { packs: 0, loose: 0 }, "500": { packs: 0, loose: 0 }, "100": { packs: 0, loose: 0 }, "50": { packs: 0, loose: 0 }, "25": { packs: 0, loose: 0 } } },
              last_tx_id: acc.last_tx_id ?? 0,
              reason: reason.trim() || undefined,
            }
          : {
              account: acc.code,
              actual_cash: amount,
              last_tx_id: acc.last_tx_id ?? 0,
              reason: reason.trim() || undefined,
            };
      const res = await api<ClosingView>("/accounts/closings", {
        method: "POST",
        body,
      });
      toast({
        kind: res.result === "balanced" ? "success" : "warning",
        title: doneTitle,
        message:
          res.result === "balanced"
            ? doneBalanced
            : `${res.result === "shortage" ? t.result.shortage : t.result.surplus}: ${moneyText(Math.abs(res.difference))}`,
      });
      onDone();
    } catch (e) {
      if (e instanceof ApiRequestError && e.code === "CLOSING_STALE") {
        // Keep the entered numbers: only the account marker changed, so refresh the status.
        setError(t.closing.stale);
        onDone();
      } else showServerError(e, specs);
    } finally {
      busyRef.current = false;
      setBusy(false);
      setConfirming(false);
    }
  }

  async function reopen() {
    if (reopenBusyRef.current || !acc.closing) return;
    const local: FormError[] = reopenReason.trim()
      ? []
      : [{ fieldId: reopenId, label: t.closing.reopenReason, message: t.closing.reasonRequired }];
    const errs = reopenForm.validate(reopenSpecs, null, {}, local);
    if (errs.length) {
      reopenForm.focusFirst();
      return;
    }
    reopenBusyRef.current = true;
    setReopenBusy(true);
    setError("");
    try {
      await api<ClosingView>(`/accounts/closings/${acc.closing!.id}/reopen`, {
        method: "POST",
        body: { reason: reopenReason.trim() },
      });
      onDone();
    } catch (e) {
      if (e instanceof ApiRequestError && e.fields?.length) {
        reopenForm.setErrors(serverErrorsToFormErrors(e, reopenSpecs));
        reopenForm.focusFirst();
      } else setError(errorText(e));
    } finally {
      reopenBusyRef.current = false;
      setReopenBusy(false);
    }
  }

  if (acc.closed && acc.closing) {
    const c = acc.closing;
    return (
      <Card>
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-slate-900">{acc.name}</h2>
            <Badge tone="green">{t.closing.closed}</Badge>
          </div>
          {c.expected_cash !== null && c.difference !== null ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <Stat label={t.closing.expected}>
                <Money value={c.expected_cash} />
              </Stat>
              <Stat label={t.closing.actual}>
                <Money value={c.actual_cash} />
              </Stat>
              <Stat label={t.closing.difference}>
                <Money value={c.difference} tone="auto" />
              </Stat>
            </div>
          ) : (
            <div className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
              {t.closing.actual}: <Money value={c.actual_cash} />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
            {c.result ? <ResultBadge result={c.result} /> : null}
            <span>
              {t.closing.closedAt}:{" "}
              <span dir="ltr">{formatDateTime(c.closed_at)}</span>
            </span>
            <span>{c.closed_by_owner ? t.closing.byOwner : t.closing.byStaff}</span>
          </div>
          {c.notes && (
            <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
              {c.notes}
            </p>
          )}
          {canReopen && (
            <div className="space-y-3 border-t border-line pt-3">
              {!reopening ? (
                <Button type="button" variant="ghost" onClick={() => setReopening(true)}>
                  {t.closing.reopen}
                </Button>
              ) : (
                <div className="space-y-3">
                  <FormField id={reopenId} label={t.closing.reopenReason} form={reopenForm}>
                    <Input
                      maxLength={300}
                      value={reopenReason}
                      disabled={reopenBusy}
                      onChange={(event) => {
                        setReopenReason(event.target.value);
                        if (reopenForm.has(reopenId)) reopenForm.clear(reopenId);
                      }}
                    />
                  </FormField>
                  <ErrorSummary form={reopenForm} />
                  <div className="flex gap-2">
                    <Button type="button" variant="success" disabled={reopenBusy} onClick={() => void reopen()}>
                      {reopenBusy ? ar.common.loading : t.closing.reopenConfirm}
                    </Button>
                    <Button type="button" variant="ghost" disabled={reopenBusy} onClick={() => setReopening(false)}>
                      {ar.common.cancel}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </Card>
    );
  }

  return (
    <Card>
      <form className="space-y-4" onSubmit={start}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">{acc.name}</h2>
          <Badge tone="amber">{t.closing.open}</Badge>
        </div>
        {isOwner && expected !== undefined && acc.day ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Stat label={t.closing.expected}>
              <Money value={expected} />
            </Stat>
            <Stat label={t.closing.opening}>
              <Money value={acc.day.opening_balance} />
            </Stat>
            <Stat label={t.closing.totalIn}>
              <Money value={acc.day.total_in} tone="in" />
            </Stat>
            <Stat label={t.closing.totalOut}>
              <Money value={acc.day.total_out} tone="out" />
            </Stat>
          </div>
        ) : (
          <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">
            {isCash ? t.closing.blind : t.closing.walletBlind}
          </p>
        )}
        {isCash && mode === "notes" && (
          <>
            <CashCounter
              disabled={confirming || busy}
              onLastFieldExit={() => document.getElementById(reasonId)?.focus()}
              onChange={(count) => {
                setDenominations(count.denominations);
                setCountedTotal(count.total);
                setCountInvalid(count.invalid);
                setActual(egpInput(count.total));
                if (form.has(actualId)) form.clear(actualId);
              }}
            />
            <FormField id={actualId} label={t.closing.actualLabel} form={form}>
              <Input type="text" inputMode="decimal" dir="ltr" readOnly value={actual} />
            </FormField>
            <button
              type="button"
              className="text-sm font-semibold text-brand underline underline-offset-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
              onClick={() => {
                setMode("direct");
                setDenominations(null);
                setCountedTotal(null);
                setCountInvalid(false);
                setActual("");
                form.clear(actualId);
              }}
            >
              {t.closing.directEntry}
            </button>
          </>
        )}
        {(!isCash || mode === "direct") && (
          <>
            {isCash && (
              <button
                type="button"
                className="text-sm font-semibold text-brand underline underline-offset-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                onClick={() => {
                  setMode("notes");
                  setDenominations(null);
                  setCountedTotal(null);
                  setCountInvalid(false);
                  setActual("");
                  form.clear(actualId);
                }}
              >
                {t.closing.backToCounter}
              </button>
            )}
            <FormField id={actualId} label={amountLabel} form={form}>
              <Input
                type="text"
                inputMode="decimal"
                placeholder="0.00"
                dir="ltr"
                value={actual}
                disabled={confirming || busy}
                onChange={(event) => {
                  setActual(event.target.value);
                  setCountedTotal(null);
                  setDenominations(null);
                  if (form.has(actualId)) form.clear(actualId);
                }}
              />
            </FormField>
          </>
        )}
        {diff !== null && (
          <p className="text-sm text-slate-600">
            {t.closing.difference}: <Money value={diff} tone="auto" />
          </p>
        )}
        <FormField id={reasonId} label={t.closing.reasonLabel} form={form}>
          <Input
            maxLength={300}
            value={reason}
            disabled={confirming || busy}
            onChange={(event) => {
              setReason(event.target.value);
              if (form.has(reasonId)) form.clear(reasonId);
            }}
          />
        </FormField>
        {error && <ErrorBox>{error}</ErrorBox>}
        <ErrorSummary form={form} />
        {canCount &&
          (confirming && amount !== null ? (
            <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
              <p className="text-sm font-semibold text-amber-900">
                {confirmText} <Money value={amount} />
                {" — "}
                {t.closing.irreversible}
              </p>
              <div className="flex gap-2">
                <Button type="button" variant="success" disabled={busy} onClick={() => void submit()}>
                  {busy ? ar.common.loading : t.closing.confirm}
                </Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
                  {ar.common.cancel}
                </Button>
              </div>
            </div>
          ) : (
            <Button type="submit" variant="success" disabled={busy}>
              {busy ? ar.common.loading : submitLabel}
            </Button>
          ))}
      </form>
    </Card>
  );
}

/** Wallet-service float: one combined closing, cash counted by denominations, wallets by their displayed balance. */
function ServiceClosingCard({
  service,
  onDone,
}: {
  service: { accounts: ServiceAccount[]; closed: boolean };
  onDone: () => void;
}) {
  const { can } = usePermissions();
  const { toast } = useToast();
  const canCount = can("action.closing.count");
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [counted, setCounted] = useState<Record<string, number>>({});
  const [countedInvalid, setCountedInvalid] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const busyRef = useRef(false);
  const form = useFormValidation();
  const specs: FieldSpec[] = service.accounts.map((a) => ({
    id: `service-amount-${a.code}`,
    label: a.name,
  }));

  if (service.closed)
    return (
      <Card>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">{t.closing.serviceTitle}</h2>
          <Badge tone="green">{t.closing.closed}</Badge>
        </div>
      </Card>
    );

  function start(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current || confirming) return;
    const local: FormError[] = [];
    for (const a of service.accounts) {
      const isCash = isCashAccount(a.type);
      const missing = isCash ? counted[a.code] === undefined : parseEgp(amounts[a.code] ?? "") === null;
      if (missing)
        local.push({
          fieldId: `service-amount-${a.code}`,
          label: a.name,
          message: t.closing.invalidAmount,
        });
      else if (isCash && countedInvalid[a.code])
        local.push({
          fieldId: `service-amount-${a.code}`,
          label: a.name,
          message: t.closing.invalidCount,
        });
    }
    const errs = form.validate(specs, null, {}, local);
    if (errs.length) {
      form.focusFirst();
      return;
    }
    setConfirming(true);
  }

  async function submit() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const res = await api<{ result: string }>("/accounts/service-closings", {
        method: "POST",
        body: {
          entries: service.accounts.map((a) => ({
            account: a.code,
            actual: isCashAccount(a.type)
              ? counted[a.code] ?? 0
              : parseEgp(amounts[a.code] ?? "") ?? 0,
          })),
          reason: reason.trim() || undefined,
        },
      });
      toast({
        kind: res.result === "shortage" ? "warning" : "success",
        title: t.closing.serviceTitle,
        message: res.result === "balanced" ? t.closing.doneBalanced : t.closing.doneTitle,
      });
      onDone();
    } catch (e) {
      if (e instanceof ApiRequestError && e.fields?.length) {
        form.setErrors(serverErrorsToFormErrors(e, specs));
        form.focusFirst();
      } else setError(errorText(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <Card>
      <form className="space-y-4" onSubmit={start}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">{t.closing.serviceTitle}</h2>
          <Badge tone="amber">{t.closing.open}</Badge>
        </div>
        {service.accounts.map((a) => {
          const id = `service-amount-${a.code}`;
          if (isCashAccount(a.type))
            return (
              <div key={a.code} className="space-y-3">
                <h3 className="text-sm font-semibold text-slate-700">{a.name}</h3>
                <CashCounter
                  disabled={busy || confirming}
                  onLastFieldExit={() => document.getElementById("service-closing-reason")?.focus()}
                  onChange={(count) => {
                    setCounted((prev) => ({ ...prev, [a.code]: count.total }));
                    setCountedInvalid((prev) => ({ ...prev, [a.code]: count.invalid }));
                    if (form.has(id)) form.clear(id);
                  }}
                />
              </div>
            );
          return (
            <div key={a.code} className="space-y-1">
              <FormField id={id} label={`${a.name} — ${t.closing.walletActualLabel}`} form={form}>
                <Input
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  placeholder="0.00"
                  value={amounts[a.code] ?? ""}
                  disabled={busy || confirming}
                  onChange={(event) => {
                    setAmounts((prev) => ({ ...prev, [a.code]: event.target.value }));
                    if (form.has(id)) form.clear(id);
                  }}
                />
              </FormField>
              <p className="text-xs text-slate-500">{t.closing.walletBlind}</p>
            </div>
          );
        })}
        <FormField id="service-closing-reason" label={t.closing.reasonLabel} form={form}>
          <Input
            maxLength={300}
            value={reason}
            disabled={busy || confirming}
            onChange={(event) => {
              setReason(event.target.value);
              if (form.has("service-closing-reason")) form.clear("service-closing-reason");
            }}
          />
        </FormField>
        {error && <ErrorBox>{error}</ErrorBox>}
        <ErrorSummary form={form} />
        {canCount &&
          (confirming ? (
            <div className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4">
              <Button type="button" variant="success" disabled={busy} onClick={() => void submit()}>
                {busy ? ar.common.loading : t.closing.confirm}
              </Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
                {ar.common.cancel}
              </Button>
            </div>
          ) : (
            <Button type="submit" variant="success" disabled={busy}>
              {busy ? ar.common.loading : t.closing.serviceSubmit}
            </Button>
          ))}
      </form>
    </Card>
  );
}

/** Owner-only, optional count of the bulk cash box. It never blocks the drawers' daily closing. */
function MainSafeCard({ main, onDone }: { main: MainStatus; onDone: () => void }) {
  const { can } = usePermissions();
  const { toast } = useToast();
  const canCount = can("action.safe.count");
  const [actual, setActual] = useState("");
  const [denominations, setDenominations] = useState<CashCount["denominations"]>(null);
  const [countedTotal, setCountedTotal] = useState<number | null>(null);
  const [countInvalid, setCountInvalid] = useState(false);
  const [mode, setMode] = useState<"notes" | "direct">("notes");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const busyRef = useRef(false);
  const form = useFormValidation();

  const actualId = "main-count-actual";
  const reasonId = "main-count-reason";
  const specs: FieldSpec[] = [
    { id: actualId, label: t.closing.actualLabel, path: "actual_cash" },
    { id: reasonId, label: t.closing.reasonLabel, path: "reason" },
  ];
  const amount = mode === "notes" ? countedTotal : parseEgp(actual);
  const diff = amount !== null ? amount - main.balance : null;

  function showServerError(e: unknown) {
    if (e instanceof ApiRequestError && e.fields?.length) {
      form.setErrors(serverErrorsToFormErrors(e, specs));
      form.focusFirst();
    } else setError(errorText(e));
  }

  function start(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current || confirming) return;
    const local: FormError[] = [];
    if (amount === null)
      local.push({ fieldId: actualId, label: t.closing.actualLabel, message: t.closing.invalidAmount });
    else if (mode === "notes" && countInvalid)
      local.push({ fieldId: actualId, label: t.closing.actualLabel, message: t.closing.invalidCount });
    else if (diff !== null && diff < 0 && !main.is_first && !reason.trim())
      local.push({ fieldId: reasonId, label: t.closing.reasonLabel, message: t.closing.mainReasonRequired });
    const errs = form.validate(specs, null, {}, local);
    if (errs.length) {
      form.focusFirst();
      return;
    }
    setConfirming(true);
  }

  async function submit() {
    if (busyRef.current || amount === null) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const res = await api<{
        result: "balanced" | "shortage" | "surplus";
        is_opening: boolean;
        difference: number;
      }>("/accounts/main/count", {
        method: "POST",
        body:
          mode === "notes"
            ? {
                denominations: denominations ?? { v: 2 as const, counts: { "20000": { packs: 0, loose: 0 }, "10000": { packs: 0, loose: 0 }, "5000": { packs: 0, loose: 0 }, "2000": { packs: 0, loose: 0 }, "1000": { packs: 0, loose: 0 }, "500": { packs: 0, loose: 0 }, "100": { packs: 0, loose: 0 }, "50": { packs: 0, loose: 0 }, "25": { packs: 0, loose: 0 } } },
                reason: reason.trim() || undefined,
              }
            : {
                actual_cash: amount,
                reason: reason.trim() || undefined,
              },
      });
      toast({
        kind: res.result === "shortage" && !res.is_opening ? "warning" : "success",
        title: t.closing.mainDone,
        message:
          res.result === "balanced" || res.is_opening
            ? t.result.balanced
            : `${res.result === "shortage" ? t.result.shortage : t.result.surplus}: ${moneyText(Math.abs(res.difference))}`,
      });
      onDone();
    } catch (e) {
      if (e instanceof ApiRequestError && e.code === "CLOSING_STALE") {
        setError(t.closing.stale);
        onDone();
      } else showServerError(e);
    } finally {
      busyRef.current = false;
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <Card>
      <form className="space-y-4" onSubmit={start}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">{t.closing.mainTitle}</h2>
            <p className="text-sm text-slate-500">{t.closing.mainOptional}</p>
          </div>
          <Badge tone="slate">{main.name}</Badge>
        </div>
        {main.is_first && (
          <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">{t.closing.mainFirst}</p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Stat label={t.closing.expected}>
            <Money value={main.balance} />
          </Stat>
          <Stat label={t.closing.depositsSince}>
            <span dir="ltr">{main.deposits_since_count.count}</span>{" "}
            {t.closing.depositsSinceTotal} <Money value={main.deposits_since_count.total} />
          </Stat>
        </div>
        <p className="text-sm text-slate-600">
          {t.closing.lastCount}:{" "}
          <span dir="ltr">{main.last_counted_at ? formatDateTime(main.last_counted_at) : t.closing.neverCounted}</span>
        </p>
        {mode === "notes" && (
          <>
            <CashCounter
              disabled={confirming || busy}
              onLastFieldExit={() => document.getElementById(reasonId)?.focus()}
              onChange={(count) => {
                setDenominations(count.denominations);
                setCountedTotal(count.total);
                setCountInvalid(count.invalid);
                setActual(egpInput(count.total));
                if (form.has(actualId)) form.clear(actualId);
              }}
            />
            <FormField id={actualId} label={t.closing.actualLabel} form={form}>
              <Input type="text" inputMode="decimal" dir="ltr" readOnly value={actual} />
            </FormField>
            <button
              type="button"
              className="text-sm font-semibold text-brand underline underline-offset-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
              onClick={() => {
                setMode("direct");
                setDenominations(null);
                setCountedTotal(null);
                setCountInvalid(false);
                setActual("");
                form.clear(actualId);
              }}
            >
              {t.closing.directEntry}
            </button>
          </>
        )}
        {mode === "direct" && (
          <>
            <button
              type="button"
              className="text-sm font-semibold text-brand underline underline-offset-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
              onClick={() => {
                setMode("notes");
                setDenominations(null);
                setCountedTotal(null);
                setCountInvalid(false);
                setActual("");
                form.clear(actualId);
              }}
            >
              {t.closing.backToCounter}
            </button>
            <FormField id={actualId} label={t.closing.actualLabel} form={form}>
              <Input
                type="text"
                inputMode="decimal"
                placeholder="0.00"
                dir="ltr"
                value={actual}
                disabled={confirming || busy}
                onChange={(event) => {
                  setActual(event.target.value);
                  setCountedTotal(null);
                  setDenominations(null);
                  if (form.has(actualId)) form.clear(actualId);
                }}
              />
            </FormField>
          </>
        )}
        {diff !== null && (
          <p className="text-sm text-slate-600">
            {t.closing.difference}: <Money value={diff} tone="auto" />
          </p>
        )}
        <FormField id={reasonId} label={t.closing.reasonLabel} form={form}>
          <Input
            maxLength={300}
            value={reason}
            disabled={confirming || busy}
            onChange={(event) => {
              setReason(event.target.value);
              if (form.has(reasonId)) form.clear(reasonId);
            }}
          />
        </FormField>
        {error && <ErrorBox>{error}</ErrorBox>}
        <ErrorSummary form={form} />
        {canCount &&
          (confirming && amount !== null ? (
            <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
              <p className="text-sm font-semibold text-amber-900">
                {t.closing.mainDone} <Money value={amount} />
                {" — "}
                {t.closing.irreversible}
              </p>
              <div className="flex gap-2">
                <Button type="button" variant="success" disabled={busy} onClick={() => void submit()}>
                  {busy ? ar.common.loading : t.closing.mainConfirm}
                </Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
                  {ar.common.cancel}
                </Button>
              </div>
            </div>
          ) : (
            <Button type="submit" variant="success" disabled={busy}>
              {busy ? ar.common.loading : t.closing.mainSubmit}
            </Button>
          ))}
      </form>
    </Card>
  );
}

function DepositReceipts({ deposits }: { deposits: DepositSlip[] }) {
  const labelOf = (from: string) =>
    from === "shop"
      ? t.cashbox.groups.shop
      : from === "repair"
        ? t.cashbox.groups.repair
        : from === "services"
          ? t.cashbox.groups.services
          : from;

  return (
    <Card>
      <h2 className="mb-4 text-lg font-bold text-slate-900">{t.closing.receiptsTitle}</h2>
      {deposits.length === 0 ? (
        <p className="text-sm text-slate-500">{t.closing.receiptsEmpty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-slate-500">
                <th className="px-3 py-2 text-start">{t.closing.receiptNumber}</th>
                <th className="px-3 py-2 text-start">{t.closing.depositFrom}</th>
                <th className="px-3 py-2 text-start">{t.cashbox.cols.in}</th>
                <th className="px-3 py-2 text-start">{t.cashbox.cols.at}</th>
                <th className="px-3 py-2 text-start">{t.closing.depositNote}</th>
              </tr>
            </thead>
            <tbody>
              {deposits.map((d) => (
                <tr key={d.number} className="border-t border-slate-100">
                  <td className="px-3 py-2" dir="ltr">
                    {d.number}
                  </td>
                  <td className="px-3 py-2">{labelOf(d.from)}</td>
                  <td className="px-3 py-2">
                    <Money value={d.amount} tone="in" />
                  </td>
                  <td className="px-3 py-2" dir="ltr">
                    {formatDateTime(d.created_at)}
                  </td>
                  <td className="px-3 py-2 text-slate-500">{d.note ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
