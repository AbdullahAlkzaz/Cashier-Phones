import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, ApiRequestError } from "../../lib/api";
import { useToast } from "../../components/Toast";
import { Button, Card, formatCount, Modal, Money, StatCard, Table, arabicDateTime } from "../../components/ui";
import { CONDITION_LABEL, PHONE_STATUS_LABEL, RESOLUTION_LABEL } from "./stocktakeLabels";
import { ErrorAlert, Pill } from "./StocktakeParts";
import type { ApproveResponse, ReviewPhone, ReviewResponse } from "./stocktakeTypes";

const money = (value: number | undefined): ReactNode =>
  typeof value === "number" ? <Money value={value} /> : <span className="text-slate-400">—</span>;

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

function PhoneTable({ rows, completed }: { rows: ReviewPhone[]; completed: boolean }) {
  return (
    <Card>
      <Table>
        <thead>
          <tr>
            <th className="p-3">الهاتف</th>
            <th className="p-3">النوع</th>
            <th className="p-3">الحالة</th>
            <th className="p-3">التكلفة</th>
            {completed && <th className="p-3">النتيجة</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.item_id} className="border-t hover:bg-slate-50">
              <td className="p-3 font-semibold">
                <span className="font-semibold text-brand">
                  {row.brand} {row.model}
                </span>
                <span className="block text-xs font-normal text-slate-400">
                  <bdi dir="ltr">{row.imei}</bdi>
                </span>
              </td>
              <td className="p-3">{CONDITION_LABEL[row.condition] ?? row.condition}</td>
              <td className="p-3">{PHONE_STATUS_LABEL[row.status] ?? row.status}</td>
              <td className="p-3">{money(row.cost_price)}</td>
              {completed && (
                <td className="p-3">
                  {row.resolution ? <Pill tone="slate">{RESOLUTION_LABEL[row.resolution] ?? row.resolution}</Pill> : "—"}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

export function ReviewPanel({
  countId,
  phase,
  canApprove,
  onChanged,
}: {
  countId: number;
  phase: "review" | "completed";
  canApprove: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [review, setReview] = useState<ReviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState<Set<number>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const completed = phase === "completed";

  // The page header owns the primary action area (same pattern as the phones tab).
  useEffect(() => {
    setSlot(document.getElementById("stocktake-action-slot"));
  }, []);

  const load = useCallback(async () => {
    try {
      setReview(await api<ReviewResponse>(`/stocktake/${countId}/review`));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل المراجعة");
    }
  }, [countId]);

  useEffect(() => {
    void load();
  }, [load, phase]);

  async function approve() {
    setBusy(true);
    try {
      const result = await api<ApproveResponse>(`/stocktake/${countId}/approve`, {
        method: "POST",
        body: { accept_changed_item_ids: [...accepted] },
      });
      toast.toast({
        kind: "success",
        title: "تم اعتماد الجرد",
        message: `عجز ${result.shortage_units} وحدة، زيادة ${result.surplus_units} وحدة، هواتف مفقودة ${result.phones_missing_marked}`,
      });
      setConfirm(false);
      onChanged();
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "لم يتم الاعتماد",
        message: e instanceof ApiRequestError ? e.messageAr : "حدث خطأ",
        persistent: true,
      });
    } finally {
      setBusy(false);
    }
  }

  async function reopen() {
    setBusy(true);
    try {
      await api(`/stocktake/${countId}/reopen`, { method: "POST", body: {} });
      onChanged();
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذر إعادة فتح العدّ",
        message: e instanceof ApiRequestError ? e.messageAr : "حدث خطأ",
      });
    } finally {
      setBusy(false);
    }
  }

  if (error) return <ErrorAlert message={error} />;
  if (!review) return <p className="text-sm text-slate-500">جاري تحميل المراجعة…</p>;

  const { totals, phones, products, unknown_imeis: unknowns } = review;
  const heldBack = products.filter((row) => row.changed_since_open && !accepted.has(row.item_id)).length;
  const nothingToApply = products.length === 0 && phones.not_found.length === 0;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="عجز بالمنتجات"
          value={`${formatCount(totals.shortage_units)} وحدة`}
          note={totals.shortage_value === undefined ? undefined : <>قيمته {money(totals.shortage_value)}</>}
        />
        <StatCard
          label="زيادة بالمنتجات"
          value={`${formatCount(totals.surplus_units)} وحدة`}
          note={totals.surplus_value === undefined ? undefined : <>قيمتها {money(totals.surplus_value)}</>}
        />
        <StatCard label="هواتف لم تُوجد" value={phones.not_found.length} note={`${phones.found} هاتف موجود`} />
        <StatCard label="IMEI للتحقيق" value={phones.anomalies.length + unknowns.length} />
      </div>

      {totals.is_estimate && (
        <p className="text-sm text-slate-500">
          القيم تقديرية لحد الاعتماد: العجز بيتسعّر فعليًا من أقدم دفعات الشراء (FIFO)، والزيادة بتكلفة الصنف الحالية.
        </p>
      )}
      {review.uncounted_products > 0 && (
        <p className="text-sm text-slate-500">
          {review.uncounted_products} صنف لم يُعدّ، وهيتم تجاهله (مش هيتحسب صفر).
        </p>
      )}

      {products.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-base font-bold text-slate-900">فروقات المنتجات</h3>
          <Card>
            <Table>
              <thead>
                <tr>
                  <th className="p-3">الصنف</th>
                  <th className="p-3">وقت الفتح</th>
                  <th className="p-3">المعدود</th>
                  <th className="p-3">الرصيد الآن</th>
                  <th className="p-3">الفرق</th>
                  <th className="p-3">القيمة</th>
                  <th className="p-3">{completed ? "النتيجة" : "رصيد اتغيّر"}</th>
                </tr>
              </thead>
              <tbody>
                {products.map((row) => (
                  <tr key={row.item_id} className="border-t hover:bg-slate-50">
                    <td className="p-3 font-semibold">
                      <span className="font-semibold text-brand">{row.name}</span>
                    </td>
                    <td className="p-3 tabular-nums">{formatCount(row.system_qty)}</td>
                    <td className="p-3 tabular-nums">{formatCount(row.counted_qty)}</td>
                    <td className="p-3 tabular-nums">{formatCount(row.current_qty)}</td>
                    <td className="p-3">
                      <Pill tone={row.delta > 0 ? "amber" : row.delta < 0 ? "red" : "green"}>
                        <bdi dir="ltr">{signed(row.delta)}</bdi>
                      </Pill>
                    </td>
                    <td className="p-3">{money(row.value)}</td>
                    <td className="p-3">
                      {completed ? (
                        row.resolution ? (
                          <Pill tone={row.resolution === "applied" ? "green" : "slate"}>
                            {RESOLUTION_LABEL[row.resolution] ?? row.resolution}
                          </Pill>
                        ) : (
                          "—"
                        )
                      ) : row.changed_since_open ? (
                        <label className="flex items-center gap-2 text-xs text-amber-800">
                          <input
                            type="checkbox"
                            disabled={!canApprove}
                            checked={accepted.has(row.item_id)}
                            aria-label={`تطبيق الفرق رغم تغيّر الرصيد: ${row.name}`}
                            onChange={(event) =>
                              setAccepted((current) => {
                                const next = new Set(current);
                                if (event.target.checked) next.add(row.item_id);
                                else next.delete(row.item_id);
                                return next;
                              })
                            }
                          />
                          الرصيد اتغيّر بعد فتح الجلسة. حدّد لتطبيق الفرق
                        </label>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        </section>
      )}

      {phones.not_found.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-base font-bold text-slate-900">هواتف لم تُوجد (هتتعلّم مفقودة عند الاعتماد)</h3>
          <PhoneTable rows={phones.not_found} completed={completed} />
        </section>
      )}

      {phones.anomalies.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-base font-bold text-slate-900">هواتف موجودة لكن مش في مخزون الجرد (للتحقيق فقط)</h3>
          <PhoneTable rows={phones.anomalies} completed={completed} />
        </section>
      )}

      {unknowns.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-base font-bold text-slate-900">IMEI غير مسجّل في النظام</h3>
          <Card>
            <ul className="space-y-1 text-sm">
              {unknowns.map((row) => (
                <li key={row.id} className="flex gap-3">
                  <span dir="ltr" className="tabular-nums">
                    {row.imei}
                  </span>
                  <span className="text-slate-500">{arabicDateTime(row.at)}</span>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}

      {nothingToApply && <p className="text-sm text-slate-500">مفيش فروقات. الاعتماد هيقفل الجلسة بس.</p>}

      {!completed &&
        canApprove &&
        slot &&
        createPortal(
          <>
            <Button variant="ghost" disabled={busy} onClick={() => void reopen()}>
              إعادة فتح العدّ
            </Button>
            <Button variant="success" disabled={busy} onClick={() => setConfirm(true)}>
              اعتماد الجرد
            </Button>
          </>,
          slot,
        )}

      <Modal
        open={confirm}
        mode="form"
        size="md"
        title="اعتماد الجرد"
        subtitle="تأكيد نهائي"
        onClose={() => setConfirm(false)}
        footer={
          <>
            <Button variant="ghost" disabled={busy} onClick={() => setConfirm(false)}>
              رجوع
            </Button>
            <Button variant="success" disabled={busy} onClick={() => void approve()}>
              تأكيد الاعتماد
            </Button>
          </>
        }
      >
        <ul className="space-y-2 text-sm text-slate-700">
          <li>هيتسجّل عجز {formatCount(totals.shortage_units)} وحدة وزيادة {formatCount(totals.surplus_units)} وحدة في المخزون.</li>
          <li>هيتعلّم {phones.not_found.length} هاتف كمفقود ويخرج من المخزون المتاح.</li>
          {heldBack > 0 && <li className="text-amber-800">{heldBack} صنف رصيده اتغيّر ولم تحدّده، هيتخطّى.</li>}
          <li>مفيش أي أثر على الصندوق. الاعتماد نهائي ولا يمكن التراجع عنه.</li>
        </ul>
      </Modal>
    </div>
  );
}
