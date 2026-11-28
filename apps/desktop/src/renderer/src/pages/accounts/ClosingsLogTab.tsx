import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { ar } from "../../lib/ar";
import { usePermissions } from "../../lib/usePermissions";
import { useToast } from "../../components/Toast";
import { Button, Card, Input, Table } from "../../components/ui";
import {
  Badge,
  EmptyRow,
  ErrorBox,
  Money,
  Pager,
  ResultBadge,
  errorText,
  formatDateTime,
  type ClosingView,
} from "./shared";

const t = ar.accounts;
const PAGE_SIZE = 25;

type Alerts = { count: number; items: ClosingView[] };
type ClosingList = {
  items: ClosingView[];
  total: number;
  page: number;
  pageSize: number;
};

export function ClosingsLogTab({ onChanged }: { onChanged: () => void }) {
  const [page, setPage] = useState(1);
  const [alerts, setAlerts] = useState<Alerts | null>(null);
  const [list, setList] = useState<ClosingList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError("");
      try {
        const [a, l] = await Promise.all([
          api<Alerts>("/accounts/closings/alerts"),
          api<ClosingList>(`/accounts/closings?page=${page}&pageSize=${PAGE_SIZE}`),
        ]);
        if (!cancelled) {
          setAlerts(a);
          setList(l);
        }
      } catch (e) {
        if (!cancelled) setError(errorText(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [page, tick]);

  return (
    <div className="space-y-6">
      {error && <ErrorBox>{error}</ErrorBox>}

      {alerts && alerts.items.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-lg font-bold text-slate-900">
            {t.log.alertsTitle}{" "}
            <span className="text-amber-700" dir="ltr">
              ({alerts.count})
            </span>
          </h2>
          {alerts.items.map((c) => (
            <AlertCard
              key={c.id}
              closing={c}
              onReviewed={() => {
                setTick((n) => n + 1);
                onChanged();
              }}
            />
          ))}
        </div>
      )}

      <Card>
        <h2 className="mb-4 text-lg font-bold text-slate-900">{t.log.title}</h2>
        <div className={loading ? "opacity-60 transition" : "transition"}>
          <Table>
            <thead>
              <tr>
                {[
                  t.log.cols.date,
                  t.log.cols.account,
                  t.closing.expected,
                  t.closing.actual,
                  t.closing.difference,
                  t.log.cols.result,
                  t.log.cols.by,
                  t.log.cols.review,
                ].map((label) => (
                  <th key={label} className="px-4 py-3">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list && list.items.length === 0 && !loading && (
                <EmptyRow cols={8}>{t.log.empty}</EmptyRow>
              )}
              {!list && loading && (
                <EmptyRow cols={8}>{ar.common.loading}</EmptyRow>
              )}
              {list?.items.map((c) => (
                <tr key={c.id} className="border-t border-slate-100">
                  <td className="whitespace-nowrap px-4 py-3">
                    <span dir="ltr">{c.closing_date}</span>
                  </td>
                  <td className="px-4 py-3">{c.account_name}</td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <Money value={c.expected_cash} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <Money value={c.actual_cash} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <Money value={c.difference} tone="auto" />
                  </td>
                  <td className="px-4 py-3">
                    <ResultBadge result={c.result} />
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {c.closed_by_owner ? t.closing.byOwner : t.closing.byStaff}
                  </td>
                  <td className="px-4 py-3">
                    {c.reviewed_at ? (
                      <Badge tone="green">{t.log.reviewed}</Badge>
                    ) : c.difference !== 0 ? (
                      <Badge tone="amber">{t.log.pending}</Badge>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
        {list && (
          <Pager
            page={page}
            pageSize={PAGE_SIZE}
            total={list.total}
            onPage={setPage}
          />
        )}
      </Card>
    </div>
  );
}

function AlertCard({
  closing,
  onReviewed,
}: {
  closing: ClosingView;
  onReviewed: () => void;
}) {
  const { can } = usePermissions();
  const canReview = can("action.closing.review");
  const { toast } = useToast();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function review() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api<ClosingView>(`/accounts/closings/${closing.id}/review`, {
        method: "POST",
        body: { note: note.trim() || undefined },
      });
      toast({
        kind: "success",
        title: t.log.reviewedToast,
        message: `${closing.account_name} — ${closing.closing_date}`,
      });
      onReviewed();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-[20px] border border-amber-200 bg-amber-50 p-5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-bold text-slate-900">{closing.account_name}</span>
        <span className="text-sm text-slate-600" dir="ltr">
          {closing.closing_date}
        </span>
        <ResultBadge result={closing.result} />
        <Money value={closing.difference} tone="auto" />
        <span className="text-xs text-slate-500">
          {t.closing.closedAt}:{" "}
          <span dir="ltr">{formatDateTime(closing.closed_at)}</span>
        </span>
      </div>
      <p className="text-sm text-slate-700">
        {t.log.reason}: {closing.notes ?? "—"}
      </p>
      {error && <ErrorBox>{error}</ErrorBox>}
      {canReview && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-56 flex-1">
            <Input
              maxLength={300}
              placeholder={t.log.notePlaceholder}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <Button variant="success" disabled={busy} onClick={() => void review()}>
            {busy ? ar.common.loading : t.log.markReviewed}
          </Button>
        </div>
      )}
    </div>
  );
}
