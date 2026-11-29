import { useEffect, useRef, useState, type FormEvent } from "react";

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
  formatAmount,
} from "./ui";
import { MoreHorizontal } from "lucide-react";
import { useToast } from "./Toast";
import { ErrorSummary } from "./forms/ErrorSummary";
import { FormField } from "./forms/FormField";
import { serverErrorsToFormErrors } from "./forms/serverErrors";
import { useFormValidation, type FieldSpec, type FormError } from "./forms/useFormValidation";

type Kind = "sale" | "purchase";
type Paged<T> = { items: T[]; page: number; page_size: number; total: number };

const errorText = (error: unknown, fallback: string) =>
  error instanceof ApiRequestError ? error.messageAr : fallback;

type Names = {
  product_name: string | null;
  phone_brand: string | null;
  phone_model: string | null;
  imei: string | null;
};
const lineName = (l: Names) =>
  l.product_name ||
  `${l.phone_brand ?? ""} ${l.phone_model ?? ""}`.trim() ||
  "—";
const NameCell = ({ l }: { l: Names }) => (
  <>
    {lineName(l)}
    {l.imei && (
      <div className="text-xs text-slate-500" dir="ltr">
        {l.imei}
      </div>
    )}
  </>
);

// ───────────────────────── create a return ─────────────────────────
type Line = Names & {
  id: number;
  phone_id: number | null;
  qty: number;
  returned_qty: number;
  returnable_qty: number;
  unit_price?: number;
  unit_cost?: number;
};
type Returnable = { invoice: { id: number; number: number }; items: Line[] };
type Picked = { qty: string; damaged: boolean };

const RETURN_SPECS: FieldSpec[] = [
  { id: "items", label: "البنود", path: "items" },
  { id: "reason", label: "سبب المرتجع", path: "reason" },
];

export function ReturnPanel({
  kind,
  invoiceId,
  invoiceNumber,
  onClose,
  onDone,
}: {
  kind: Kind;
  invoiceId: number;
  invoiceNumber: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const { can } = usePermissions();
  const canReturn = can(
    kind === "sale" ? "action.sale.return" : "action.purchase.return",
  );
  const toast = useToast();
  const requestId = useRef(
    globalThis.crypto?.randomUUID?.() ??
      `ret-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const [data, setData] = useState<Returnable | null>(null);
  const [picked, setPicked] = useState<Record<number, Picked>>({});
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState("");
  const form = useFormValidation();

  useEffect(() => {
    let cancelled = false;
    const path =
      kind === "sale"
        ? `/sales/${invoiceId}/returnable`
        : `/purchases/${invoiceId}/returnable`;
    api<Returnable>(path)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((error) => {
        if (!cancelled) setLoadError(errorText(error, "تعذر تحميل بنود الفاتورة"));
      });
    return () => {
      cancelled = true;
    };
  }, [kind, invoiceId]);

  const unitOf = (l: Line) => (kind === "sale" ? l.unit_price : l.unit_cost) ?? 0;
  const lines = data?.items.filter((l) => l.returnable_qty > 0) ?? [];
  const qtyOf = (l: Line) => {
    const n = Number(picked[l.id]?.qty ?? "0");
    return Number.isInteger(n) && n >= 1 && n <= l.returnable_qty ? n : 0;
  };
  const total = lines.reduce((sum, l) => sum + qtyOf(l) * unitOf(l), 0);

  function setPick(id: number, patch: Partial<Picked>) {
    setPicked((current) => ({
      ...current,
      [id]: { qty: "", damaged: false, ...current[id], ...patch },
    }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canReturn || saving || !data) return;
    const chosen = lines.filter((l) => qtyOf(l) > 0);
    const local: FormError[] = [];
    if (!chosen.length)
      local.push({ fieldId: "items", label: "البنود", message: "اختر صنفاً واحداً على الأقل للإرجاع" });
    const errs = form.validate(RETURN_SPECS, null, { reason: reason.trim() }, local);
    if (errs.length) {
      form.focusFirst();
      return;
    }
    setSaving(true);
    setMessage("");
    const common = {
      request_id: requestId.current,
      return_date: new Date().toLocaleDateString("en-CA"),
      reason: reason.trim() || undefined,
    };
    type Created = { number: number; total_refund: number };
    try {
      const created =
        kind === "sale"
          ? await api<Created>("/sale-returns", {
              method: "POST",
              body: {
                ...common,
                sales_invoice_id: invoiceId,
                items: chosen.map((l) => ({
                  sales_item_id: l.id,
                  qty: qtyOf(l),
                  restock: !picked[l.id]?.damaged,
                })),
              },
            })
          : await api<Created>("/purchase-returns", {
              method: "POST",
              body: {
                ...common,
                purchase_invoice_id: invoiceId,
                items: chosen.map((l) => ({
                  purchase_item_id: l.id,
                  qty: qtyOf(l),
                })),
              },
            });
      toast.toast({
        kind: "success",
        title: "تم تسجيل المرتجع",
        message: `مرتجع رقم ${created.number} بمبلغ ${formatAmount(created.total_refund)} ${kind === "sale" ? "(خرج من خزينة المحل)" : "(دخل خزينة المحل)"}`,
      });
      onDone();
    } catch (error) {
      if (error instanceof ApiRequestError) {
        const list = serverErrorsToFormErrors(error, RETURN_SPECS);
        if (list.length) {
          form.setErrors(list);
          form.focusFirst();
          return;
        }
      }
      setMessage(errorText(error, "تعذر تسجيل المرتجع"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="mt-5 space-y-4 rounded-xl border border-amber-200 bg-amber-50/60 p-4"
      data-testid="return-panel"
    >
      <ErrorSummary form={form} />
      <div>
        <h3 className="text-lg font-bold text-slate-900">
          {kind === "sale"
            ? `مرتجع من فاتورة بيع #${invoiceNumber}`
            : `مرتجع للمورد من فاتورة شراء #${invoiceNumber}`}
        </h3>
        <p className="mt-1 text-sm text-slate-600">
          {kind === "sale"
            ? "المبلغ يُردّ للعميل من خزينة المحل بنفس سعر البيع."
            : "المتاح للإرجاع هو المتبقي فعلاً في المخزون من هذه الفاتورة. المبلغ يدخل خزينة المحل بسعر الشراء."}
        </p>
      </div>
      {loadError && <div className="text-sm text-red-700">{loadError}</div>}
      {!data && !loadError && (
        <div className="py-4 text-center text-slate-500">جاري التحميل…</div>
      )}
      {data && lines.length === 0 && (
        <div className="py-4 text-center text-slate-500">
          لا توجد أصناف متاحة للإرجاع في هذه الفاتورة
        </div>
      )}
      {data && lines.length > 0 && (
        <>
          <Table>
            <thead>
              <tr>
                <th className="p-3">الصنف</th>
                <th className="p-3">{kind === "sale" ? "المباع" : "المشترى"}</th>
                <th className="p-3">سبق إرجاعه</th>
                <th className="p-3">المتاح للإرجاع</th>
                <th className="p-3">كمية المرتجع</th>
                {kind === "sale" && <th className="p-3">تالف؟</th>}
                <th className="p-3">المبلغ</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr className="border-t" key={l.id}>
                  <td className="p-3">
                    <NameCell l={l} />
                  </td>
                  <td className="p-3">{l.qty}</td>
                  <td className="p-3">{l.returned_qty}</td>
                  <td className="p-3">{l.returnable_qty}</td>
                  <td className="p-3">
                    {l.phone_id !== null ? (
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          className="size-5"
                          checked={qtyOf(l) === 1}
                          onChange={(e) =>
                            setPick(l.id, { qty: e.target.checked ? "1" : "" })
                          }
                        />
                        إرجاع
                      </label>
                    ) : (
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={l.returnable_qty}
                        className="w-24"
                        value={picked[l.id]?.qty ?? ""}
                        onChange={(e) => {
                          const n = Math.floor(Number(e.target.value));
                          setPick(l.id, {
                            qty:
                              e.target.value === ""
                                ? ""
                                : String(
                                    Math.min(Math.max(n || 0, 0), l.returnable_qty),
                                  ),
                          });
                        }}
                      />
                    )}
                  </td>
                  {kind === "sale" && (
                    <td className="p-3">
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="size-5"
                          checked={Boolean(picked[l.id]?.damaged)}
                          onChange={(e) =>
                            setPick(l.id, { damaged: e.target.checked })
                          }
                        />
                        لا يرجع للمخزون
                      </label>
                    </td>
                  )}
                  <td className="p-3">{<Money value={qtyOf(l) * unitOf(l)} />}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <FormField id="reason" label="سبب المرتجع (اختياري)" form={form}>
              <Input
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </FormField>
            <div className="self-end text-lg">
              الإجمالي المتوقع (قبل الضريبة):{" "}
              <strong>{<Money value={total} />}</strong>
            </div>
          </div>
        </>
      )}
      {message && (
        <div role="alert" className="text-sm text-red-700">
          {message}
        </div>
      )}
      {!canReturn && (
        <div role="note" className="text-sm text-slate-600">
          لا تملك صلاحية تسجيل المرتجع
        </div>
      )}
      <div className="flex gap-2">
        {canReturn && (
          <Button type="submit" variant="success" disabled={saving}>
            {saving ? "جاري الحفظ…" : "اعتماد المرتجع"}
          </Button>
        )}
        <Button type="button" variant="ghost" onClick={onClose}>
          إلغاء
        </Button>
      </div>
    </form>
  );
}

// ───────────────────────── returns list ─────────────────────────
type ListRow = {
  id: number;
  number: number;
  return_date: string;
  total_refund: number;
  reason: string | null;
  invoice_number: number | null;
  supplier_name?: string | null;
  debt_reduction?: number;
  cash_refund?: number;
};
type ReturnItem = Names & {
  id: number;
  qty: number;
  line_total: number;
  restock?: number;
};
type ReturnDetail = ListRow & { items: ReturnItem[] };

export function ReturnsList({ kind }: { kind: Kind }) {
  const { can } = usePermissions();
  const canList = can(kind === "sale" ? "page.sales" : "page.purchases");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [data, setData] = useState<Paged<ListRow> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [menu, setMenu] = useState<number | null>(null);
  const [details, setDetails] = useState<Record<number, ReturnDetail>>({});
  const base = kind === "sale" ? "/sale-returns" : "/purchase-returns";

  async function fetchJson<T>(path: string): Promise<T> {
    return api<T>(path);
  }

  useEffect(() => {
    if (!canList) {
      setData(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError("");
      const query = new URLSearchParams({
        page: String(page),
        page_size: "10",
        search,
      });
      fetchJson<Paged<ListRow>>(`${base}?${query}`)
        .then((result) => {
          if (!cancelled) setData(result);
        })
        .catch((e) => {
          if (!cancelled) setError(errorText(e, "تعذر تحميل المرتجعات"));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [canList, kind, page, search]);

  async function toggle(id: number) {
    if (open === id) {
      setOpen(null);
      return;
    }
    setOpen(id);
    if (details[id]) return;
    try {
      const detail = await fetchJson<ReturnDetail>(`${base}/${id}`);
      setDetails((current) => ({ ...current, [id]: detail }));
    } catch (e) {
      setError(errorText(e, "تعذر تحميل تفاصيل المرتجع"));
    }
  }

  const pages = Math.max(
    1,
    Math.ceil((data?.total ?? 0) / (data?.page_size ?? 10)),
  );
  const cols = kind === "purchase" ? 8 : 6;
  return (
    <Card data-testid="returns-list">
      <div className="mb-5 max-w-sm">
        <Field label="بحث برقم المرتجع">
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </Field>
      </div>
      {error && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}
      {!canList ? (
        <div role="note" className="py-8 text-center text-slate-500">
          لا تملك صلاحية عرض المرتجعات
        </div>
      ) : loading && !data ? (
        <div className="py-8 text-center text-slate-500">جاري التحميل…</div>
      ) : !data?.items.length ? (
        <div className="py-8 text-center text-slate-500">
          {kind === "sale" ? "لا توجد مرتجعات مبيعات" : "لا توجد مرتجعات شراء"}
        </div>
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                <th className="p-3">رقم المرتجع</th>
                <th className="p-3">التاريخ</th>
                <th className="p-3">
                  {kind === "sale" ? "فاتورة البيع" : "فاتورة الشراء"}
                </th>
                {kind === "purchase" && <th className="p-3">المورد</th>}
                <th className="p-3">
                  {kind === "sale" ? "المردود للعميل" : "المستلم من المورد"}
                </th>
                {kind === "purchase" && <th className="p-3">الطريقة</th>}
                <th className="p-3">السبب</th>
                <th className="p-3" aria-label="خيارات" />
              </tr>
            </thead>
            <tbody>
              {data.items.map((row) => {
                const detail = details[row.id];
                return (
                  <FragmentRow key={row.id}>
                    <tr
                      className="cursor-pointer border-t hover:bg-slate-50"
                      onClick={() => void toggle(row.id)}
                    >
                      <td className="p-3 font-bold">
                        <bdi dir="ltr">#{row.number}</bdi>
                      </td>
                      <td className="p-3">{arabicDate(row.return_date)}</td>
                      <td className="p-3">
                        {row.invoice_number ? (
                          <bdi dir="ltr">#{row.invoice_number}</bdi>
                        ) : (
                          "—"
                        )}
                      </td>
                      {kind === "purchase" && (
                        <td className="p-3">{row.supplier_name || "—"}</td>
                      )}
                      <td className="p-3"><Money value={row.total_refund} /></td>
                      {kind === "purchase" && (
                        <td className="p-3">
                          <span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">
                            {(row.cash_refund ?? row.total_refund) > 0
                              ? "استرداد نقدي"
                              : "خصم من الحساب"}
                          </span>
                        </td>
                      )}
                      <td className="p-3">{row.reason || "—"}</td>
                      <td className="relative p-3" onClick={(event) => event.stopPropagation()}>
                        <button
                          type="button"
                          aria-label={`خيارات المرتجع ${row.number}`}
                          aria-expanded={menu === row.id}
                          className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
                          onClick={() => setMenu(menu === row.id ? null : row.id)}
                        >
                          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                        </button>
                        {menu === row.id && (
                          <div
                            role="menu"
                            className="absolute left-2 top-10 z-10 min-w-[150px] rounded-xl border border-slate-200 bg-white p-1 shadow-lg"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              className="block w-full rounded-lg px-3 py-2 text-right text-sm hover:bg-slate-50"
                              onClick={() => {
                                setMenu(null);
                                void toggle(row.id);
                              }}
                            >
                              {open === row.id ? "إخفاء التفاصيل" : "التفاصيل"}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                    {open === row.id && (
                      <tr className="bg-slate-50">
                        <td colSpan={cols} className="p-3">
                          {!detail ? (
                            "جاري التحميل…"
                          ) : (
                            <table className="w-full text-sm">
                              <thead>
                                <tr className="text-slate-500">
                                  <th className="p-2 text-start">الصنف</th>
                                  <th className="p-2 text-start">الكمية</th>
                                  <th className="p-2 text-start">المبلغ</th>
                                  {kind === "sale" && (
                                    <th className="p-2 text-start">الحالة</th>
                                  )}
                                </tr>
                              </thead>
                              <tbody>
                                {detail.items.map((item) => (
                                  <tr key={item.id}>
                                    <td className="p-2">
                                      <NameCell l={item} />
                                    </td>
                                    <td className="p-2">{item.qty}</td>
                                    <td className="p-2">
                                      {<Money value={item.line_total} />}
                                    </td>
                                    {kind === "sale" && (
                                      <td className="p-2">
                                        {item.restock === 1
                                          ? "رجع للمخزون"
                                          : "تالف"}
                                      </td>
                                    )}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </td>
                      </tr>
                    )}
                  </FragmentRow>
                );
              })}
            </tbody>
          </Table>
          <div className="mt-4 flex items-center justify-between text-sm">
            <span>إجمالي النتائج: {data.total}</span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="ghost"
                className="h-9 px-3"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                السابق
              </Button>
              <span className="py-2">
                صفحة {page} من {pages}
              </span>
              <Button
                type="button"
                variant="ghost"
                className="h-9 px-3"
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                التالي
              </Button>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}

function FragmentRow({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
