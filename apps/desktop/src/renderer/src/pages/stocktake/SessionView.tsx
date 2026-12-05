import { useCallback, useEffect, useState } from "react";
import { ArrowRight, ClipboardList, Package, Smartphone } from "lucide-react";
import { api, ApiRequestError } from "../../lib/api";
import { useToast } from "../../components/Toast";
import { PageHeader } from "../../components/PageHeader";
import { Tabs, type TabItem } from "../../components/Tabs";
import { Button, Card, Field, formatCount, Input, Modal, StatCard, arabicDateTime } from "../../components/ui";
import { usePermissions } from "../../lib/usePermissions";
import { PHASE_LABEL, PHASE_TONE, SCOPE_LABEL } from "./stocktakeLabels";
import { PhonesCounting } from "./PhonesCounting";
import { ProductsCounting } from "./ProductsCounting";
import { ReviewPanel } from "./ReviewPanel";
import { ErrorAlert, Pill } from "./StocktakeParts";
import type { CountDetail } from "./stocktakeTypes";

export function SessionView({
  id,
  onBack,
  onChanged,
}: {
  id: number;
  onBack: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const { can } = usePermissions();
  const canCount = can("action.stocktake.count");
  const canApprove = can("action.stocktake.approve");
  const [detail, setDetail] = useState<CountDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"products" | "phones" | null>(null);
  const [finishOpen, setFinishOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setDetail(await api<CountDetail>(`/stocktake/${id}`));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل الجلسة");
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(path: string, body: unknown, failTitle: string, after: () => void) {
    setBusy(true);
    try {
      await api(`/stocktake/${id}/${path}`, { method: "POST", body });
      after();
      await load();
      onChanged();
    } catch (e) {
      toast.toast({
        kind: "error",
        title: failTitle,
        message: e instanceof ApiRequestError ? e.messageAr : "حدث خطأ",
        persistent: true,
      });
    } finally {
      setBusy(false);
    }
  }

  if (error) {
    return (
      <div className="space-y-4">
        <ErrorAlert message={error} />
        <Button variant="ghost" onClick={onBack}>
          رجوع للقائمة
        </Button>
      </div>
    );
  }
  if (!detail) return <p className="text-slate-500">جاري التحميل…</p>;

  const { summary, phase } = detail;
  const showProducts = detail.scope !== "phones";
  const showPhones = detail.scope !== "products";
  const activeTab = tab ?? (showProducts ? "products" : "phones");
  const tabs: TabItem[] = [
    ...(showProducts ? [{ key: "products", label: "المنتجات", icon: Package }] : []),
    ...(showPhones ? [{ key: "phones", label: "الهواتف", icon: Smartphone }] : []),
  ];
  const cancellable = canApprove && (phase === "counting" || phase === "review");

  return (
    <div className="space-y-6">
      <PageHeader
        icon={ClipboardList}
        title={`جرد رقم ${formatCount(detail.id)}`}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-2">
            {SCOPE_LABEL[detail.scope]} · {arabicDateTime(detail.created_at)}
            <Pill tone={PHASE_TONE[phase]}>{PHASE_LABEL[phase]}</Pill>
          </span>
        }
        action={
          <>
            <Button variant="ghost" onClick={onBack}>
              <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
              رجوع للقائمة
            </Button>
            {cancellable && (
              <Button variant="danger" disabled={busy} onClick={() => setCancelOpen(true)}>
                إلغاء الجلسة
              </Button>
            )}
            {phase === "review" && canApprove && <div id="stocktake-action-slot" className="flex flex-wrap gap-3" />}
            {phase === "counting" && canCount && (
              <Button disabled={busy} onClick={() => setFinishOpen(true)}>
                إنهاء العدّ وبدء المراجعة
              </Button>
            )}
          </>
        }
      />

      {phase === "counting" && (
        <Tabs tabs={tabs} active={activeTab} onChange={(key) => setTab(key as "products" | "phones")} />
      )}

      {(phase === "counting" || phase === "review") && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {showProducts && (
            <StatCard
              label="منتجات تم عدّها"
              value={`${formatCount(summary.products_counted)} / ${formatCount(summary.products_total)}`}
              icon={Package}
            />
          )}
          {showProducts && (
            <StatCard label="منتجات فيها فروقات" value={formatCount(summary.products_with_difference)} />
          )}
          {showPhones && (
            <StatCard
              label="هواتف تم مسحها"
              value={`${formatCount(summary.phones_found)} / ${formatCount(summary.phones_total)}`}
              icon={Smartphone}
            />
          )}
          {showPhones && (
            <StatCard label="IMEI للتحقيق" value={formatCount(summary.phones_anomalies + summary.unknown_imeis)} />
          )}
        </div>
      )}

      {phase === "counting" && (
        <>
          {!canCount && (
            <Card>
              <p className="text-sm text-slate-600">ليس لديك صلاحية العدّ في هذه الجلسة. العرض للمتابعة فقط.</p>
            </Card>
          )}
          {activeTab === "products" && showProducts && (
            <ProductsCounting countId={id} readOnly={!canCount} onProgress={() => void load()} />
          )}
          {activeTab === "phones" && showPhones && (
            <PhonesCounting countId={id} readOnly={!canCount} onProgress={() => void load()} />
          )}
        </>
      )}

      {phase === "review" &&
        (canApprove ? (
          <ReviewPanel
            countId={id}
            phase="review"
            canApprove
            onChanged={() => {
              void load();
              onChanged();
            }}
          />
        ) : (
          <Card>
            <p className="text-sm text-slate-700">انتهى العدّ. الجرد بانتظار مراجعة المالك واعتماده.</p>
          </Card>
        ))}

      {phase === "completed" &&
        (canApprove ? (
          <ReviewPanel countId={id} phase="completed" canApprove={false} onChanged={() => void load()} />
        ) : (
          <Card>
            <p className="text-sm text-slate-700">
              تم اعتماد الجرد في {arabicDateTime(detail.completed_at)}.
            </p>
          </Card>
        ))}

      {phase === "cancelled" && (
        <Card>
          <p className="text-sm text-slate-700">
            أُلغيت الجلسة في {arabicDateTime(detail.cancelled_at)}
            {detail.cancel_reason ? `. السبب: ${detail.cancel_reason}` : "."}
          </p>
        </Card>
      )}

      <Modal
        open={finishOpen}
        mode="form"
        size="md"
        title="إنهاء العدّ"
        onClose={() => setFinishOpen(false)}
        footer={
          <>
            <Button variant="ghost" disabled={busy} onClick={() => setFinishOpen(false)}>
              رجوع للعدّ
            </Button>
            <Button
              disabled={busy}
              onClick={() => void run("close", {}, "تعذر إنهاء العدّ", () => setFinishOpen(false))}
            >
              إنهاء العدّ
            </Button>
          </>
        }
      >
        <ul className="space-y-2 text-sm text-slate-700">
          <li>الهواتف اللي ماتمسحتش هتتحسب «لم تُوجد» في المراجعة.</li>
          <li>المنتجات اللي ماتعدّتش هتتجاهل ومش هتتحسب صفر.</li>
          <li>لن يتغيّر أي رصيد قبل اعتماد المالك.</li>
        </ul>
      </Modal>

      <Modal
        open={cancelOpen}
        mode="form"
        size="md"
        title="إلغاء جلسة الجرد"
        dirty={reason.trim() !== ""}
        onClose={() => setCancelOpen(false)}
        footer={
          <>
            <Button variant="ghost" disabled={busy} onClick={() => setCancelOpen(false)}>
              رجوع
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() =>
                void run("cancel", { reason: reason.trim() || undefined }, "تعذر إلغاء الجلسة", () => {
                  setCancelOpen(false);
                  setReason("");
                })
              }
            >
              تأكيد الإلغاء
            </Button>
          </>
        }
      >
        <Field label="سبب الإلغاء (اختياري)">
          <Input value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <p className="mt-3 text-sm text-slate-500">الإلغاء لا يغيّر أي رصيد أو حالة هاتف.</p>
      </Modal>
    </div>
  );
}
