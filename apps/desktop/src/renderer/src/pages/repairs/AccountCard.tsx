import { AlertTriangle, ReceiptText } from "lucide-react";
import { Card, Money, Table } from "../../components/ui";
import { AmountRow } from "./components";
import { agreedPrice, type Detail, type PriceRequest } from "./shared";
import { formatDateTime } from "../accounts/shared";

/** The fixed «الحساب» card: estimate, final, held deposit, remaining, then owner-only cost/profit. */
export function AccountCard({
  ticket,
  held,
  fullView,
  canSeeMoney,
}: {
  ticket: Detail;
  held: number;
  fullView: boolean;
  canSeeMoney: boolean;
}) {
  const agreed = agreedPrice(ticket);
  const remaining = agreed === null ? null : agreed - held;
  const overHeld = agreed !== null && held > agreed;

  return (
    <Card className="space-y-4 xl:sticky xl:top-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-slate-900">الحساب</h2>
        <ReceiptText className="h-5 w-5 text-slate-400" aria-hidden="true" />
      </div>

      <div className="space-y-2.5">
        <AmountRow label="التقدير" value={ticket.estimated_price} />
        <AmountRow label="السعر النهائي" value={ticket.final_price} />
        <AmountRow label="العربون المحتجز" value={held} />
        <AmountRow label="سعر القطع للعميل" value={ticket.parts_price} />
      </div>

      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
        <div className="text-sm font-semibold text-slate-600">المتبقي على العميل</div>
        <div
          className={`mt-1 text-2xl font-bold ${
            remaining === null ? "text-slate-400" : remaining > 0 ? "text-red-700" : "text-emerald-700"
          }`}
        >
          {remaining === null ? "— (لسه مفيش سعر)" : <Money value={remaining} tone="inherit" />}
        </div>
        {remaining !== null && remaining === 0 && (
          <div className="mt-1 text-xs font-semibold text-emerald-700">مدفوع بالكامل</div>
        )}
      </div>

      {overHeld && (
        <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <div className="mb-1 flex items-center gap-2 font-bold">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            العربون المحتجز أكبر من السعر المتفق عليه
          </div>
          <p>تعديل السعر بموافقة العميل أو إلغاء مع إرجاع.</p>
        </div>
      )}

      {fullView && (
        <div className="space-y-2.5 border-t border-slate-200 pt-3">
          <AmountRow label="تكلفة القطع (للمالك)" value={ticket.parts_cost ?? 0} />
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="text-slate-600">الربح (للمالك)</span>
            <span className="font-semibold text-emerald-700">
              {ticket.profit === null || ticket.profit === undefined ? (
                "— بعد تحديد السعر النهائي"
              ) : (
                <Money value={ticket.profit} tone="inherit" />
              )}
            </span>
          </div>
        </div>
      )}

      {canSeeMoney && ticket.price_requests.length > 0 && (
        <div className="border-t border-slate-200 pt-3">
          <h3 className="mb-2 text-sm font-bold text-slate-800">سجل تعديل السعر</h3>
          <PriceRequestLog requests={ticket.price_requests} canSeeMoney={canSeeMoney} />
        </div>
      )}
    </Card>
  );
}

const REQUEST_STATUS: Record<PriceRequest["status"], { label: string; className: string }> = {
  pending: { label: "بانتظار الرد", className: "bg-amber-50 text-amber-800 ring-amber-200" },
  approved: { label: "وافق", className: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  rejected: { label: "رفض", className: "bg-red-50 text-red-700 ring-red-200" },
};

export function PriceRequestLog({
  requests,
  canSeeMoney,
}: {
  requests: PriceRequest[];
  canSeeMoney: boolean;
}) {
  return (
    <Table>
      <thead>
        <tr>
          {canSeeMoney && <th className="p-2.5">من</th>}
          {canSeeMoney && <th className="p-2.5">إلى</th>}
          <th className="p-2.5">السبب</th>
          <th className="p-2.5">الحالة</th>
          <th className="p-2.5">الطريقة</th>
          <th className="p-2.5">التاريخ</th>
        </tr>
      </thead>
      <tbody>
        {requests.map((request) => {
          const status = REQUEST_STATUS[request.status];
          return (
            <tr className="border-t" key={request.id}>
              {canSeeMoney && (
                <td className="p-2.5">
                  {request.old_price !== null ? <Money value={request.old_price} /> : "—"}
                </td>
              )}
              {canSeeMoney && (
                <td className="p-2.5">
                  <Money value={request.new_price} />
                </td>
              )}
              <td className="p-2.5">{request.reason}</td>
              <td className="p-2.5">
                <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${status.className}`}>
                  {status.label}
                </span>
              </td>
              <td className="p-2.5">
                {request.decision_channel === "phone"
                  ? "اتصال"
                  : request.decision_channel === "in_person"
                    ? "حضوري"
                    : request.decision_channel === "message"
                      ? "رسالة"
                      : "—"}
              </td>
              <td className="p-2.5 ltr-num">{formatDateTime(request.requested_at)}</td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}
