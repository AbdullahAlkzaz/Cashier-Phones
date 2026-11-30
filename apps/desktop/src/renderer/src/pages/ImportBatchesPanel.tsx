import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { api, ApiRequestError } from "../lib/api";
import { Button, Card, Modal, Money, Table } from "../components/ui";

type Batch = {
  id: number;
  file_name: string;
  file_hash: string;
  mode: string;
  create_categories: number;
  new_count: number;
  updated_count: number;
  skipped_count: number;
  error_count: number;
  warning_count: number;
  opening_value: number;
  created_at: string;
  status: "completed" | "cancelled";
  cancelled_at: string | null;
};

type BatchItem = {
  id: number;
  product_id: number;
  product_name: string;
  action: "new" | "updated";
  opening_qty: number;
  unit_cost: number;
  notes: string | null;
  lot_id: number | null;
};

type BatchDetail = {
  batch: Batch;
  items: BatchItem[];
  blockers: string[];
};

function cairoDate(value: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function messageOf(error: unknown): string {
  return error instanceof ApiRequestError ? error.messageAr : "تعذر إكمال الطلب";
}

export function ImportBatchesPanel({ onClose }: { onClose: () => void }) {
  // Hooks first; the detail modal below is conditional JSX only.
  const [batches, setBatches] = useState<Batch[]>([]);
  const [detail, setDetail] = useState<BatchDetail | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    setError("");
    try {
      setBatches(await api<Batch[]>("/inventory/import/batches"));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function openDetail(id: number) {
    setBusy(true);
    setError("");
    try {
      setDetail(await api<BatchDetail>(`/inventory/import/batches/${id}`));
      setConfirmCancel(false);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (!detail || !confirmCancel) {
      setConfirmCancel(true);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api(`/inventory/import/batches/${detail.batch.id}/cancel`, {
        method: "POST",
      });
      await load();
      await openDetail(detail.batch.id);
      setConfirmCancel(false);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-red-700">
          {error}
        </div>
      )}
      <Card>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold">دفعات الاستيراد</h2>
          <Button
            type="button"
            variant="ghost"
            aria-label="إغلاق دفعات الاستيراد"
            onClick={onClose}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
        {loading ? (
          <p className="py-6 text-center text-slate-500">جاري التحميل…</p>
        ) : batches.length === 0 ? (
          <p className="py-6 text-center text-slate-500">لا توجد دفعات مستوردة بعد.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <thead>
                <tr>
                  <th>الرقم</th>
                  <th>الملف</th>
                  <th>الوقت</th>
                  <th>جديدة</th>
                  <th>محدَّثة</th>
                  <th>القيمة الافتتاحية</th>
                  <th>الحالة</th>
                  <th>إجراء</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((batch) => (
                  <tr key={batch.id}>
                    <td>{batch.id}</td>
                    <td className="max-w-[220px] truncate">{batch.file_name}</td>
                    <td dir="ltr">{cairoDate(batch.created_at)}</td>
                    <td>{batch.new_count}</td>
                    <td>{batch.updated_count}</td>
                    <td><Money value={batch.opening_value} /></td>
                    <td>{batch.status === "cancelled" ? "ملغاة" : "مكتملة"}</td>
                    <td>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => void openDetail(batch.id)}
                        disabled={busy}
                      >
                        تفاصيل
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </Card>

      <Modal
        open={detail !== null}
        size="lg"
        title={`تفاصيل الدفعة ${detail?.batch.id ?? ""}`}
        subtitle={detail?.batch.file_name}
        testId="import-batch-detail"
        onClose={() => setDetail(null)}
      >
        {detail && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <p>الحالة: {detail.batch.status === "cancelled" ? "ملغاة" : "مكتملة"}</p>
              <p>القيمة الافتتاحية: <Money value={detail.batch.opening_value} /></p>
              <p>جديدة: {detail.batch.new_count} — محدَّثة: {detail.batch.updated_count}</p>
              <p>أخطاء: {detail.batch.error_count} — تحذيرات: {detail.batch.warning_count}</p>
            </div>
            <div className="max-h-64 overflow-auto">
              <Table>
                <thead>
                  <tr>
                    <th>المنتج</th>
                    <th>الإجراء</th>
                    <th>الكمية الافتتاحية</th>
                    <th>التكلفة</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.items.map((item) => (
                    <tr key={item.id}>
                      <td>{item.product_name}</td>
                      <td>{item.action === "new" ? "جديد" : "تحديث"}</td>
                      <td>{item.opening_qty}</td>
                      <td><Money value={item.unit_cost} /></td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            {detail.blockers.length > 0 && (
              <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-800">
                <p className="font-bold">لا يمكن إلغاء الدفعة؛ توجد حركة لاحقة على:</p>
                <ul className="mt-2 list-disc px-5">
                  {detail.blockers.map((blocker) => (
                    <li key={blocker}>{blocker}</li>
                  ))}
                </ul>
              </div>
            )}
            {confirmCancel && (
              <div role="alertdialog" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-700">
                <p>سيتم عكس الرصيد الافتتاحي وتعطيل المنتجات الجديدة. هل تريد المتابعة؟</p>
                <div className="mt-3 flex gap-2">
                  <Button type="button" variant="danger" onClick={() => void cancel()} disabled={busy}>
                    تأكيد الإلغاء
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => setConfirmCancel(false)}>
                    تراجع
                  </Button>
                </div>
              </div>
            )}
            {detail.batch.status === "completed" && !confirmCancel && (
              <div className="flex justify-end">
                <Button type="button" variant="danger" onClick={() => void cancel()} disabled={busy}>
                  {busy ? "جاري الإلغاء…" : "إلغاء الدفعة"}
                </Button>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
