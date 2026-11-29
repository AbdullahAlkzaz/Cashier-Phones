import { useEffect, useState } from "react";
import { Printer, RotateCcw, X } from "lucide-react";
import { api, ApiRequestError } from "../lib/api";
import { usePermissions } from "../lib/usePermissions";
import {
  Button,
  Card,
  Money,
  StatCard,
  Table,
  arabicDateTime,
  formatAmount,
  paymentStatusBadge,
} from "./ui";
import { useToast } from "./Toast";

type Payment = { account: string; name: string; type: string; amount: number };
type Item = {
  id: number;
  product_name?: string | null;
  phone_brand?: string | null;
  phone_model?: string | null;
  imei?: string | null;
  qty: number;
  unit_price: number;
  line_total: number;
};
type Return = {
  id: number;
  number: number;
  return_date: string;
  total_refund: number;
};
type Detail = {
  id: number;
  number: number;
  invoice_date: string;
  created_at: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  seller_name?: string | null;
  sale_kind?: "products" | "phones" | "mixed" | null;
  status: string;
  return_status?: "none" | "partial" | "full";
  returned_total?: number;
  subtotal: number;
  tax: number;
  total: number;
  paid?: number;
  remaining?: number;
  payment_status?: "paid" | "partial" | "unpaid";
  profit?: number;
  payments?: Payment[];
  items: Item[];
  returns?: Return[];
};

export const SALE_DETAIL_TESTID = "sale-detail-dialog";

/**
 * The only sale-invoice detail view. Every caller opens it by invoice id; it
 * reads one detail endpoint so the dashboard, list and print flows agree.
 */
export function SaleDetailDialog({
  invoiceId,
  onClose,
  onReturn,
}: {
  invoiceId: number | null;
  onClose: () => void;
  onReturn: (invoice: { id: number; number: number }) => void;
}) {
  const { can } = usePermissions();
  const toast = useToast();
  const [data, setData] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [printing, setPrinting] = useState(false);

  // All hooks run before any early return, including when the dialog is closed.
  useEffect(() => {
    if (invoiceId === null) return;
    let alive = true;
    setLoading(true);
    setError("");
    api<Detail>(`/sales/${invoiceId}`)
      .then((result) => {
        if (alive) setData(result);
      })
      .catch((e) => {
        if (alive) setError(e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل التفاصيل");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [invoiceId]);

  async function print() {
    if (!data || printing) return;
    setPrinting(true);
    try {
      await api(`/print/sales/${data.id}`, { method: "POST" });
      toast.toast({ kind: "success", title: "تم إرسال الفاتورة للطابعة", message: "" });
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذرت الطباعة",
        message: e instanceof ApiRequestError ? e.messageAr : "حدث خطأ أثناء الطباعة",
        persistent: true,
      });
    } finally {
      setPrinting(false);
    }
  }

  if (invoiceId === null) return null;

  const sale = data?.id === invoiceId ? data : null;
  const canReturn =
    sale !== null &&
    sale.status !== "void" &&
    sale.return_status !== "full" &&
    can("action.sale.return");
  const itemName = (item: Item) =>
    item.product_name || `${item.phone_brand ?? ""} ${item.phone_model ?? ""}`.trim() || "—";

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={sale ? `تفاصيل الفاتورة ${sale.number}` : "تفاصيل الفاتورة"}
      data-testid={SALE_DETAIL_TESTID}
      onClick={onClose}
    >
      <div className="max-h-[90vh] w-full max-w-4xl overflow-auto" onClick={(e) => e.stopPropagation()}>
        <Card className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-xl font-bold">
                تفاصيل فاتورة البيع <bdi dir="ltr">#{sale?.number ?? invoiceId}</bdi>
              </h2>
              {sale?.status === "void" ? (
                <span className="rounded-full bg-red-50 px-2 py-1 text-xs font-semibold text-red-700">ملغاة</span>
              ) : (
                paymentStatusBadge(sale?.payment_status)
              )}
              {sale?.return_status === "full" && (
                <span className="rounded-full bg-violet-50 px-2 py-1 text-xs font-semibold text-violet-700">مرتجع كلي</span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {can("action.print.sale") && sale?.status !== "void" && (
                <Button type="button" variant="primary" disabled={printing} onClick={() => void print()}>
                  <Printer className="ml-2 inline h-4 w-4" aria-hidden="true" />
                  {printing ? "جاري الطباعة…" : "طباعة"}
                </Button>
              )}
              {canReturn && (
                <Button type="button" variant="success" data-testid="sale-detail-return" onClick={() => sale && onReturn(sale)}>
                  <RotateCcw className="ml-2 inline h-4 w-4" aria-hidden="true" />
                  مرتجع
                </Button>
              )}
              <Button type="button" variant="ghost" onClick={onClose}>
                <X className="ml-2 inline h-4 w-4" aria-hidden="true" />
                إغلاق
              </Button>
            </div>
          </div>

          {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
          {!sale ? (
            <div className="space-y-3 py-4" data-testid="sale-detail-skeleton">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-12 animate-pulse rounded-xl bg-slate-100" />
              ))}
            </div>
          ) : (
            <>
              {loading && <p className="text-xs text-slate-500">جاري التحديث…</p>}
              <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-4 text-sm md:grid-cols-4">
                <div>التاريخ والساعة: <strong>{arabicDateTime(sale.created_at, sale.invoice_date)}</strong></div>
                <div>العميل: <strong>{sale.customer_name || "عميل نقدي"}</strong></div>
                <div>البائع: <strong>{sale.seller_name || "—"}</strong></div>
                <div>النوع: <strong>{sale.sale_kind === "phones" ? "هواتف" : sale.sale_kind === "mixed" ? "مختلط" : "منتجات"}</strong></div>
              </div>

              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="قبل الضريبة" value={<Money value={sale.subtotal} tone="inherit" />} />
                <StatCard label="الضريبة" value={<Money value={sale.tax} tone="inherit" />} />
                <StatCard label="الإجمالي" value={<Money value={sale.total} tone="inherit" />} />
                <StatCard label="المدفوع" value={<Money value={sale.paid ?? 0} tone="inherit" />} />
              </div>
              {(sale.remaining ?? 0) > 0 && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-lg font-bold text-red-700" data-testid="sale-detail-remaining">
                  الباقي: <Money value={sale.remaining ?? 0} tone="payable" />
                </div>
              )}

              <div className="rounded-xl border border-slate-200 p-4" data-testid="sale-detail-payments">
                <h3 className="mb-2 font-semibold">طرق الدفع</h3>
                {sale.payments?.length ? (
                  <div className="grid grid-cols-1 gap-2 text-sm md:grid-cols-3">
                    {sale.payments.map((p, i) => (
                      <div key={`${p.account}-${i}`} className="flex justify-between rounded-lg bg-slate-50 px-3 py-2">
                        <span>{p.type === "cash" ? "نقدًا" : p.name || p.account}</span>
                        <Money value={p.amount} tone="inherit" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-slate-500">آجل</p>
                )}
              </div>

              <div data-testid="sale-detail-items">
                <h3 className="mb-2 font-semibold">الأصناف</h3>
                <Table>
                  <thead>
                    <tr>
                      <th className="p-3">الصنف</th>
                      <th className="p-3">IMEI</th>
                      <th className="p-3">الكمية</th>
                      <th className="p-3">السعر</th>
                      <th className="p-3">الإجمالي</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sale.items.map((item) => (
                      <tr key={item.id} className="border-t">
                        <td className="p-3">{itemName(item)}</td>
                        <td className="p-3" dir="ltr">{item.imei || "—"}</td>
                        <td className="p-3">{item.qty}</td>
                        <td className="p-3"><Money value={item.unit_price} tone="inherit" /></td>
                        <td className="p-3"><Money value={item.line_total} tone="inherit" /></td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>

              {sale.returns && sale.returns.length > 0 && (
                <div data-testid="sale-detail-returns">
                  <h3 className="mb-2 font-semibold">المرتجعات على هذه الفاتورة</h3>
                  <Table>
                    <thead><tr><th className="p-3">رقم المرتجع</th><th className="p-3">التاريخ</th><th className="p-3">المبلغ المسترد</th></tr></thead>
                    <tbody>
                      {sale.returns.map((ret) => (
                        <tr key={ret.id} className="border-t">
                          <td className="p-3"><bdi dir="ltr">#{ret.number}</bdi></td>
                          <td className="p-3">{ret.return_date}</td>
                          <td className="p-3"><Money value={ret.total_refund} tone="inherit" /></td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                  <p className="mt-2 text-sm text-slate-500">صافي المرتجعات: {formatAmount(sale.returned_total ?? 0)}</p>
                </div>
              )}

              {can("view.cost") && (
                <div className="max-w-xs" data-testid="sale-detail-profit">
                  <StatCard label="الربح" value={<Money value={sale.profit ?? 0} tone="inherit" />} />
                </div>
              )}
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
