import { useEffect, useState } from "react";

import { api, ApiRequestError } from "../lib/api";
import { usePermissions } from "../lib/usePermissions";
import {
  Button,
  Card,
  Field,
  Input,
  Table,
  Money,
  arabicDate,
  paymentStatusBadge,
} from "../components/ui";
import { MoreHorizontal } from "lucide-react";

type Row = {
  id: number;
  number: number;
  invoice_date: string;
  total: number;
  status: string;
  seller_name: string;
  seller_phone: string | null;
  national_id_masked: string | null;
  devices: string | null;
  kind?: "products" | "phones";
  paid?: number;
  returned?: number;
  remaining?: number;
  payment_status?: "paid" | "partial" | "unpaid";
};
type Paged<T> = { items: T[]; page: number; page_size: number; total: number };
type Detail = {
  id: number;
  number: number;
  invoice_date: string;
  total: number;
  status: string;
  notes?: string | null;
  seller: { name: string; phone: string | null; national_id: string | null };
  items: Array<{
    id: number;
    phone_brand?: string | null;
    phone_model?: string | null;
    imei?: string | null;
    qty: number;
    unit_cost: number;
    line_total: number;
  }>;
};

const PAGE_SIZE = 10;
const statusLabel = (status: string) =>
  status === "posted" ? "معتمدة" : status;
const errorText = (error: unknown) =>
  error instanceof ApiRequestError ? error.messageAr : "تعذر تحميل البيانات";

export function IndividualPurchases() {
  const { can } = usePermissions();
  const canView = can("page.purchases") && can("tab.purchases.individual");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<Row> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [openMenu, setOpenMenu] = useState<number | null>(null);

  useEffect(() => {
    if (!canView) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError("");
      const query = new URLSearchParams({
        page: String(page),
        page_size: String(PAGE_SIZE),
        search,
      });
      api<Paged<Row>>(`/individual-purchases?${query.toString()}`)
        .then((result) => {
          if (!cancelled) setData(result);
        })
        .catch((e) => {
          if (!cancelled) setError(errorText(e));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [canView, search, page]);

  async function openDetail(id: number) {
    setError("");
    try {
      setDetail(await api<Detail>(`/individual-purchases/${id}`));
    } catch (e) {
      setError(errorText(e));
    }
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  if (!canView)
    return (
      <Card className="p-6 text-center text-slate-600">
        لا تملك صلاحية عرض مشتريات الأفراد.
      </Card>
    );

  return (
    <div className="space-y-6" data-testid="individual-purchases">
      <Card className="space-y-4">
        <div>
          <h2 className="text-xl font-bold">مشتريات الأفراد</h2>
          <p className="mt-1 text-sm text-slate-500">
            هواتف مستعملة اشتريتها من أفراد. بيانات البائعين لمن يملك الصلاحية.
          </p>
        </div>
        <Field label="بحث">
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="ابحث بالاسم أو التليفون أو الرقم القومي أو IMEI"
          />
        </Field>
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-red-700">
            {error}
          </div>
        )}
        <Table>
          <thead>
            <tr>
              <th className="p-3">رقم الفاتورة</th>
              <th className="p-3">التاريخ</th>
              <th className="p-3">البائع</th>
              <th className="p-3">النوع</th>
              <th className="p-3">الإجمالي</th>
              <th className="p-3">المدفوع</th>
              <th className="p-3">الباقي</th>
              <th className="p-3">السداد</th>
              <th className="p-3" aria-label="خيارات" />
            </tr>
          </thead>
          <tbody>
            {(!data || data.items.length === 0) && (
              <tr>
                <td colSpan={9} className="p-6 text-center text-slate-500">
                  {loading || !data
                    ? "جاري التحميل…"
                    : "لا توجد مشتريات من أفراد"}
                </td>
              </tr>
            )}
            {data?.items.map((row) => {
              const remaining = row.remaining ?? 0;
              return (
                <tr
                  key={row.id}
                  className="cursor-pointer border-t hover:bg-slate-50"
                  onClick={() => void openDetail(row.id)}
                >
                  <td className="p-3 font-bold">
                    <bdi dir="ltr">#{row.number}</bdi>
                    {(row.returned ?? 0) > 0 && (
                      <span className="mt-1 block w-fit rounded-full bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-700">
                        عليها مرتجع
                      </span>
                    )}
                  </td>
                  <td className="p-3">{arabicDate(row.invoice_date)}</td>
                  <td className="p-3">فرد · {row.seller_name}</td>
                  <td className="p-3">
                    <span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">
                      {row.kind === "products" ? "منتجات" : "هواتف"}
                    </span>
                  </td>
                  <td className="p-3">
                    <Money value={row.total} />
                    {(row.returned ?? 0) > 0 && (
                      <span className="mt-1 block text-xs text-slate-500">
                        مرتجع −<Money value={row.returned!} tone="inherit" />
                      </span>
                    )}
                  </td>
                  <td className="p-3"><Money value={row.paid ?? 0} /></td>
                  <td className="p-3">
                    <Money value={remaining} tone={remaining > 0 ? "payable" : "default"} />
                  </td>
                  <td className="p-3">{paymentStatusBadge(row.payment_status)}</td>
                  <td className="relative p-3" onClick={(event) => event.stopPropagation()}>
                    <button
                      type="button"
                      aria-label={`خيارات الفاتورة ${row.number}`}
                      aria-expanded={openMenu === row.id}
                      className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
                      onClick={() => setOpenMenu(openMenu === row.id ? null : row.id)}
                    >
                      <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                    </button>
                    {openMenu === row.id && (
                      <div
                        role="menu"
                        className="absolute left-2 top-10 z-10 min-w-[140px] rounded-xl border border-slate-200 bg-white p-1 shadow-lg"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          className="block w-full rounded-lg px-3 py-2 text-right text-sm hover:bg-slate-50"
                          onClick={() => {
                            setOpenMenu(null);
                            void openDetail(row.id);
                          }}
                        >
                          التفاصيل
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
        {data && data.total > PAGE_SIZE && (
          <div className="flex items-center justify-between text-sm">
            <Button
              type="button"
              variant="ghost"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              السابق
            </Button>
            <span>
              صفحة {page} من {pages}
            </span>
            <Button
              type="button"
              variant="ghost"
              disabled={page >= pages}
              onClick={() => setPage(page + 1)}
            >
              التالي
            </Button>
          </div>
        )}
      </Card>
      {detail && (
        <Card className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold">
              فاتورة شراء #{detail.number} من فرد
            </h3>
            <Button type="button" variant="ghost" onClick={() => setDetail(null)}>
              إغلاق
            </Button>
          </div>
          <div className="grid grid-cols-1 gap-3 rounded-xl bg-slate-50 p-4 text-sm md:grid-cols-4">
            <div>
              الاسم: <strong>{detail.seller.name}</strong>
            </div>
            <div>
              التليفون:{" "}
              <strong dir="ltr">{detail.seller.phone ?? "—"}</strong>
            </div>
            <div>
              الرقم القومي:{" "}
              <strong dir="ltr">{detail.seller.national_id ?? "—"}</strong>
            </div>
            <div>
              التاريخ: <strong>{arabicDate(detail.invoice_date)}</strong>
            </div>
          </div>
          <Table>
            <thead>
              <tr>
                <th className="p-3">الجهاز</th>
                <th className="p-3">IMEI</th>
                <th className="p-3">سعر الشراء</th>
              </tr>
            </thead>
            <tbody>
              {detail.items.map((item) => (
                <tr key={item.id} className="border-t">
                  <td className="p-3">
                    {`${item.phone_brand ?? ""} ${item.phone_model ?? ""}`.trim() ||
                      "—"}
                  </td>
                  <td className="p-3">
                    <span dir="ltr">{item.imei ?? "—"}</span>
                  </td>
                  <td className="p-3">{<Money value={item.line_total} />}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <div className="text-sm">
            الإجمالي: <strong>{<Money value={detail.total} />}</strong>
            {" · "}
            الحالة: <strong>{statusLabel(detail.status)}</strong>
          </div>
          {detail.notes && (
            <div className="text-sm text-slate-600">ملاحظات: {detail.notes}</div>
          )}
        </Card>
      )}
    </div>
  );
}
