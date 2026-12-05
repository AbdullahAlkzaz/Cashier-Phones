import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, FilePlus2, Printer } from "lucide-react";
import { paymentAccountLabel } from "@cashier/shared";

import { api, ApiRequestError } from "../lib/api";
import { Button, Card, Money } from "./ui";
import { useToast } from "./Toast";
import { PhoneNumber } from "./PhoneNumber";

export type ReceiptSale = {
  id: number;
  number: number;
  invoice_date: string;
  subtotal: number;
  tax_rate_bp: number;
  tax: number;
  total: number;
  paid?: number;
  remaining?: number;
  customer_name?: string | null;
  items: Array<{
    id: number;
    product_name?: string;
    phone_brand?: string;
    phone_model?: string;
    imei?: string;
    qty: number;
    unit_price: number;
    line_total: number;
  }>;
  payments?: Array<{ account: string; name: string; type: string; amount: number }>;
};

const payLabel = (p: { name: string; type: string }) => paymentAccountLabel(p);

/** Shown right after an invoice is saved: the thank-you page = the receipt, with printing. F9 print, F2 new invoice. */
export function SaleReceipt({ sale, onNew }: { sale: ReceiptSale; onNew: () => void }) {
  const toast = useToast();
  const [shop, setShop] = useState<Record<string, string>>({});
  const [printing, setPrinting] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    void api<Record<string, string>>("/settings")
      .then(setShop)
      .catch(() => undefined);
  }, []);

  const print = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setPrinting(true);
    try {
      await api(`/print/sales/${sale.id}`, { method: "POST" });
      toast.toast({ kind: "success", title: "تم إرسال الفاتورة للطابعة", message: "" });
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "تعذرت الطباعة",
        message: e instanceof ApiRequestError ? e.messageAr : "حدث خطأ أثناء الطباعة",
        persistent: true,
      });
    } finally {
      busy.current = false;
      setPrinting(false);
    }
  }, [sale.id, toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F9") {
        e.preventDefault();
        void print();
      } else if (e.key === "F2") {
        e.preventDefault();
        onNew();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [print, onNew]);

  const payments = sale.payments ?? [];
  return (
    <div className="mx-auto max-w-md space-y-4">
      <div className="flex items-center gap-3 rounded-2xl bg-emerald-50 p-4 text-emerald-800">
        <CheckCircle2 className="h-8 w-8 shrink-0" aria-hidden="true" />
        <div>
          <div className="text-lg font-bold">تم اعتماد الفاتورة رقم {sale.number}</div>
          <div className="text-sm">
            {(sale.remaining ?? 0) > 0
              ? "تم خصم المخزون وتسجيل الباقي على العميل. شكرًا لتعاملكم معنا."
              : "تم خصم المخزون وتسجيل المقبوضات. شكرًا لتعاملكم معنا."}
          </div>
        </div>
      </div>
      <Card className="space-y-3 text-sm">
        <div className="text-center space-y-0.5">
          {shop.shop_name && <div className="text-xl font-bold">{shop.shop_name}</div>}
          {shop.shop_address && <div className="text-slate-500">{shop.shop_address}</div>}
          {(shop.shop_phone || shop.shop_phone2) && (
            <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-slate-500 ltr-num">
              {shop.shop_phone ? <PhoneNumber value={shop.shop_phone} /> : null}
              {shop.shop_phone && shop.shop_phone2 ? <span aria-hidden="true">-</span> : null}
              {shop.shop_phone2 ? <PhoneNumber value={shop.shop_phone2} /> : null}
            </div>
          )}
        </div>
        <div className="flex justify-between border-y border-dashed border-slate-300 py-2">
          <span>فاتورة بيع #{sale.number}</span>
          <span className="ltr-num">{sale.invoice_date}</span>
        </div>
        <div className="space-y-1.5">
          {sale.items.map((x) => (
            <div key={x.id} className="flex justify-between gap-3">
              <span>
                {x.product_name || `${x.phone_brand ?? ""} ${x.phone_model ?? ""}`.trim()}
                {x.qty > 1 && <span className="text-slate-500"> × {x.qty}</span>}
                {x.imei && <div className="text-xs text-slate-500 ltr-num">{x.imei}</div>}
              </span>
              <strong className="whitespace-nowrap">{<Money value={x.line_total} />}</strong>
            </div>
          ))}
        </div>
        <div className="space-y-1 border-t border-dashed border-slate-300 pt-2">
          {sale.tax_rate_bp > 0 && (
            <div className="flex justify-between">
              <span>الضريبة</span>
              <span>{<Money value={sale.tax} />}</span>
            </div>
          )}
          <div className="flex justify-between text-lg font-bold">
            <span>الإجمالي</span>
            <span>{<Money value={sale.total} />}</span>
          </div>
          {(sale.remaining ?? 0) > 0 && (
            <>
              <div className="flex justify-between">
                <span>المدفوع</span>
                <span>{<Money value={sale.paid ?? 0} tone="success" />}</span>
              </div>
              <div className="flex justify-between font-bold text-red-700">
                <span>الباقي{sale.customer_name ? ` على ${sale.customer_name}` : ""}</span>
                <span>{<Money value={sale.remaining!} tone="payable" />}</span>
              </div>
            </>
          )}
        </div>
        <div className="space-y-1 rounded-xl bg-slate-50 p-3">
          <div className="font-semibold text-slate-600">طريقة الدفع</div>
          {payments.length ? (
            payments.map((p) => (
              <div key={p.account} className="flex justify-between">
                <span>{payLabel(p)}</span>
                <span>{<Money value={p.amount} />}</span>
              </div>
            ))
          ) : (sale.remaining ?? 0) > 0 ? (
            <div>آجل</div>
          ) : (
            <div>نقدي</div>
          )}
        </div>
        {shop.warranty_text && <div className="text-xs text-slate-500">{shop.warranty_text}</div>}
        {shop.receipt_footer && <div className="text-center text-slate-500">{shop.receipt_footer}</div>}
      </Card>
      <div className="flex flex-wrap gap-2">
        <Button variant="success" className="flex-1" disabled={printing} onClick={() => void print()}>
          <Printer className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
          {printing ? "جاري الطباعة…" : "طباعة الإيصال (F9)"}
        </Button>
        <Button variant="primary" className="flex-1" onClick={onNew}>
          <FilePlus2 className="ml-2 inline-block h-4 w-4" aria-hidden="true" />
          فاتورة جديدة (F2)
        </Button>
      </div>
    </div>
  );
}
