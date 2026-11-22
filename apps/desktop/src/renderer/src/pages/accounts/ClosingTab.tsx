import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import { ar } from "../../lib/ar";
import { useOwner } from "../../lib/useOwner";
import { useToast } from "../../components/Toast";
import { Button, Card, Field, Input } from "../../components/ui";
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

const t = ar.accounts;

type DaySummary = {
  opening_balance: number;
  total_in: number;
  total_out: number;
};
type StatusAccount = {
  code: string;
  name: string;
  closed: boolean;
  closing: ClosingView | null;
  expected_cash?: number;
  day?: DaySummary;
};
type Status = { date: string; accounts: StatusAccount[] };

export function ClosingTab({ onChanged }: { onChanged: () => void }) {
  const owner = useOwner();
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

  // Re-load when the owner session changes: the owner also receives the expected amount.
  useEffect(() => {
    void load();
  }, [load, owner.active]);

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
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">
        {t.closing.today}: <span dir="ltr">{status.date}</span>
      </p>
      {error && <ErrorBox>{error}</ErrorBox>}
      <div className="grid gap-6 lg:grid-cols-2">
        {status.accounts.map((acc) => (
          <ClosingCard
            key={acc.code}
            acc={acc}
            isOwner={owner.active}
            onDone={() => {
              void load();
              onChanged();
            }}
          />
        ))}
      </div>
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
  const { toast } = useToast();
  const [actual, setActual] = useState("");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const amount = parseEgp(actual);
  const expected = acc.expected_cash;
  const diff =
    amount !== null && expected !== undefined ? amount - expected : null;

  async function submit() {
    if (amount === null || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await api<ClosingView>("/accounts/closings", {
        method: "POST",
        body: {
          account: acc.code,
          actual_cash: amount,
          reason: reason.trim() || undefined,
        },
      });
      toast({
        kind: res.result === "balanced" ? "success" : "warning",
        title: t.closing.doneTitle,
        message:
          res.result === "balanced"
            ? t.closing.doneBalanced
            : `${res.result === "shortage" ? t.result.shortage : t.result.surplus}: ${moneyText(Math.abs(res.difference))}`,
      });
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      setConfirming(false);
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
          <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
            <ResultBadge result={c.result} />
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
        </div>
      </Card>
    );
  }

  return (
    <Card>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (amount !== null) setConfirming(true);
        }}
      >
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
            {t.closing.blind}
          </p>
        )}
        <Field
          label={t.closing.actualLabel}
          error={actual && amount === null ? t.closing.invalidAmount : undefined}
        >
          <Input
            inputMode="decimal"
            placeholder="0.00"
            value={actual}
            disabled={confirming || busy}
            onChange={(event) => setActual(event.target.value)}
          />
        </Field>
        {diff !== null && (
          <p className="text-sm text-slate-600">
            {t.closing.difference}: <Money value={diff} tone="auto" />
          </p>
        )}
        <Field label={t.closing.reasonLabel}>
          <Input
            maxLength={300}
            value={reason}
            disabled={confirming || busy}
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
        {error && <ErrorBox>{error}</ErrorBox>}
        {confirming && amount !== null ? (
          <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
            <p className="text-sm font-semibold text-amber-900">
              {t.closing.confirmText} <Money value={amount} />
              {" — "}
              {t.closing.irreversible}
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="success"
                disabled={busy}
                onClick={() => void submit()}
              >
                {busy ? ar.common.loading : t.closing.confirm}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setConfirming(false)}
              >
                {ar.common.cancel}
              </Button>
            </div>
          </div>
        ) : (
          <Button type="submit" variant="success" disabled={amount === null}>
            {t.closing.submit}
          </Button>
        )}
      </form>
    </Card>
  );
}
