import { Fragment, useEffect, useState } from "react";
import { api, ApiRequestError } from "../lib/api";
import { useOwner } from "../lib/useOwner";
import { Button, Card, Field, IconButton, Input, Table } from "../components/ui";
import { formatEGP } from "@cashier/shared";
import { ArrowRight, FilePlus2, Pencil } from "lucide-react";

type SupplierInfo = {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  business: string | null;
  notes: string | null;
  is_active: number;
};
type Stats = {
  invoice_count: number;
  void_count: number;
  total_purchases: number;
  first_invoice_date: string | null;
  last_invoice_date: string | null;
};
type Paged<T> = { items: T[]; page: number; page_size: number; total: number };
type Invoice = {
  id: number;
  number: number;
  kind: string;
  invoice_date: string;
  total: number;
  status: string;
};
type InvoiceItem = {
  id: number;
  product_name: string | null;
  phone_brand: string | null;
  phone_model: string | null;
  imei: string | null;
  qty: number;
  unit_cost: number;
  line_total: number;
};
type TopProduct = {
  product_id: number;
  name: string;
  total_qty: number;
  total_cost: number;
  invoice_count: number;
  last_unit_cost: number;
  last_invoice_date: string;
};
type PhoneRow = {
  phone_id: number;
  brand: string;
  model: string;
  storage: string | null;
  color: string | null;
  imei: string;
  status: string;
  unit_cost: number;
  invoice_id: number;
  invoice_number: number;
  invoice_date: string;
  invoice_status: string;
};
type Tab = "invoices" | "products" | "phones";

const money = formatEGP;

const PAGE_SIZE = 20;
const TABS: Array<{ key: Tab; label: string }> = [
  { key: "invoices", label: "فواتير الشراء" },
  { key: "products", label: "الأصناف المشتراة" },
  { key: "phones", label: "الهواتف" },
];
const INVOICE_STATUS: Record<string, { label: string; cls: string }> = {
  posted: { label: "معتمدة", cls: "bg-emerald-50 text-emerald-700" },
  void: { label: "ملغاة", cls: "bg-red-50 text-red-700" },
  draft: { label: "مسودة", cls: "bg-slate-100 text-slate-600" },
};
const PHONE_STATUS: Record<string, string> = {
  in_stock: "متاح",
  sold: "مباع",
  damaged: "تالف",
  returned_to_supplier: "مرتجع للمورد",
  reserved: "محجوز",
};

const join = (...parts: string[]) => parts.filter(Boolean).join("&");
function errorText(error: unknown): string {
  return error instanceof ApiRequestError
    ? error.messageAr
    : "حدث خطأ غير متوقع";
}

function Pager({
  page,
  total,
  onChange,
}: {
  page: number;
  total: number;
  onChange: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return (
    <div className="mt-4 flex items-center justify-between text-sm text-slate-600">
      <span>
        الصفحة {page} من {pages} ({total} نتيجة)
      </span>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="ghost"
          className="h-9 px-3 text-sm"
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
        >
          السابق
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="h-9 px-3 text-sm"
          disabled={page >= pages}
          onClick={() => onChange(page + 1)}
        >
          التالي
        </Button>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const info = INVOICE_STATUS[status] ?? {
    label: status,
    cls: "bg-slate-100 text-slate-600",
  };
  return (
    <span
      className={`rounded-full px-2.5 py-1 text-xs font-semibold ${info.cls}`}
    >
      {info.label}
    </span>
  );
}

export function SupplierDetails({
  supplier,
  onBack,
  onEdit,
  onNewPurchase,
}: {
  supplier: SupplierInfo;
  onBack: () => void;
  onEdit: () => void;
  onNewPurchase?: () => void;
}) {
  const owner = useOwner();
  const [tab, setTab] = useState<Tab>("invoices");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [stats, setStats] = useState<Stats | null>(null);
  const [invoices, setInvoices] = useState<Paged<Invoice> | null>(null);
  const [invoicePage, setInvoicePage] = useState(1);
  const [products, setProducts] = useState<TopProduct[] | null>(null);
  const [phones, setPhones] = useState<Paged<PhoneRow> | null>(null);
  const [phonePage, setPhonePage] = useState(1);
  const [phoneSearch, setPhoneSearch] = useState("");
  const [openInvoice, setOpenInvoice] = useState<number | null>(null);
  const [itemsByInvoice, setItemsByInvoice] = useState<
    Record<number, InvoiceItem[]>
  >({});
  const [message, setMessage] = useState("");
  const [invoiceErrors, setInvoiceErrors] = useState<Record<number, string>>(
    {},
  );

  const rangeKey = join(
    from ? `date_from=${from}` : "",
    to ? `date_to=${to}` : "",
  );

  useEffect(() => {
    let cancelled = false;
    if (owner.active)
      api<{ stats: Stats }>(`/suppliers/${supplier.id}/summary?${rangeKey}`)
        .then((result) => {
          if (!cancelled) setStats(result.stats);
        })
        .catch((error) => {
          if (!cancelled) setMessage(errorText(error));
        });
    return () => {
      cancelled = true;
    };
  }, [owner.active, supplier.id, rangeKey]);

  useEffect(() => {
    let cancelled = false;
    if (owner.active && tab === "invoices")
      api<Paged<Invoice>>(
        `/suppliers/${supplier.id}/purchases?${join(rangeKey, `page=${invoicePage}`, `page_size=${PAGE_SIZE}`)}`,
      )
        .then((result) => {
          if (!cancelled) setInvoices(result);
        })
        .catch((error) => {
          if (!cancelled) setMessage(errorText(error));
        });
    return () => {
      cancelled = true;
    };
  }, [owner.active, tab, supplier.id, rangeKey, invoicePage]);

  useEffect(() => {
    let cancelled = false;
    if (owner.active && tab === "products")
      api<TopProduct[]>(
        `/suppliers/${supplier.id}/top-products?${join(rangeKey, "limit=50")}`,
      )
        .then((result) => {
          if (!cancelled) setProducts(result);
        })
        .catch((error) => {
          if (!cancelled) setMessage(errorText(error));
        });
    return () => {
      cancelled = true;
    };
  }, [owner.active, tab, supplier.id, rangeKey]);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    if (owner.active && tab === "phones")
      timer = window.setTimeout(() => {
        api<Paged<PhoneRow>>(
          `/suppliers/${supplier.id}/phones?${join(`search=${encodeURIComponent(phoneSearch)}`, `page=${phonePage}`, `page_size=${PAGE_SIZE}`)}`,
        )
          .then((result) => {
            if (!cancelled) setPhones(result);
          })
          .catch((error) => {
            if (!cancelled) setMessage(errorText(error));
          });
      }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [owner.active, tab, supplier.id, phoneSearch, phonePage]);

  async function loadInvoiceItems(invoiceId: number) {
    setInvoiceErrors((current) => ({ ...current, [invoiceId]: "" }));
    try {
      const detail = await api<{ items?: InvoiceItem[] }>(
        `/purchases/${invoiceId}`,
      );
      setItemsByInvoice((current) => ({
        ...current,
        [invoiceId]: detail.items ?? [],
      }));
    } catch (error) {
      setInvoiceErrors((current) => ({
        ...current,
        [invoiceId]: errorText(error),
      }));
    }
  }

  async function toggleInvoice(invoiceId: number) {
    if (openInvoice === invoiceId) {
      setOpenInvoice(null);
      return;
    }
    setOpenInvoice(invoiceId);
    if (itemsByInvoice[invoiceId]) return;
    await loadInvoiceItems(invoiceId);
  }

  const itemName = (item: InvoiceItem) =>
    item.product_name ??
    ([item.phone_brand, item.phone_model].filter(Boolean).join(" ") || "—");

  return (
    <div className="space-y-6">
      <div className="sticky -top-8 z-20 -mx-8 -mt-8 border-b border-slate-200 bg-surface px-8 pb-4 pt-8 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold text-slate-900">
            {supplier.name}
          </h1>
          <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-600">
            {supplier.business && <span>النشاط: {supplier.business}</span>}
            {supplier.phone && (
              <span>
                الهاتف: <span dir="ltr">{supplier.phone}</span>
              </span>
            )}
            {supplier.address && <span>العنوان: {supplier.address}</span>}
            <span>{supplier.is_active === 1 ? "نشط" : "معطل"}</span>
          </div>
          {supplier.notes && (
            <div className="mt-1 text-sm text-slate-500">{supplier.notes}</div>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          {onNewPurchase && supplier.is_active === 1 && (
            <IconButton
              type="button"
              icon={FilePlus2}
              label="فاتورة شراء جديدة"
              variant="success"
              onClick={onNewPurchase}
            />
          )}
          <IconButton
            type="button"
            icon={Pencil}
            label="تعديل"
            variant="primary"
            onClick={onEdit}
          />
          <IconButton
            type="button"
            icon={ArrowRight}
            label="رجوع للموردين"
            onClick={onBack}
          />
        </div>
      </div>

      {message && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          {message}
        </div>
      )}

      <Card>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <Field label="من تاريخ">
            <Input
              type="date"
              value={from}
              onChange={(event) => {
                setFrom(event.target.value);
                setInvoicePage(1);
              }}
            />
          </Field>
          <Field label="إلى تاريخ">
            <Input
              type="date"
              value={to}
              onChange={(event) => {
                setTo(event.target.value);
                setInvoicePage(1);
              }}
            />
          </Field>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="rounded-xl bg-slate-50 p-4">
            <div className="text-xs text-slate-500">عدد الفواتير</div>
            <div className="mt-1 text-xl font-bold text-slate-900">
              {stats ? stats.invoice_count : "—"}
            </div>
            {stats && stats.void_count > 0 && (
              <div className="text-xs text-red-600">
                {stats.void_count} ملغاة
              </div>
            )}
          </div>
          <div className="rounded-xl bg-slate-50 p-4">
            <div className="text-xs text-slate-500">إجمالي المشتريات</div>
            <div className="mt-1 text-xl font-bold text-slate-900">
              {stats ? money(stats.total_purchases) : "—"}
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 p-4">
            <div className="text-xs text-slate-500">أول فاتورة</div>
            <div className="mt-1 text-xl font-bold text-slate-900">
              {stats?.first_invoice_date ?? "—"}
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 p-4">
            <div className="text-xs text-slate-500">آخر فاتورة</div>
            <div className="mt-1 text-xl font-bold text-slate-900">
              {stats?.last_invoice_date ?? "—"}
            </div>
          </div>
        </div>
      </Card>

      <div className="flex gap-2">
        {TABS.map((item) => (
          <Button
            key={item.key}
            type="button"
            variant={tab === item.key ? "primary" : "ghost"}
            className="h-10 px-4 text-sm"
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </Button>
        ))}
      </div>

      {tab === "invoices" && (
        <Card>
          <Table>
            <thead>
              <tr>
                <th className="p-3">رقم الفاتورة</th>
                <th className="p-3">التاريخ</th>
                <th className="p-3">النوع</th>
                <th className="p-3">الإجمالي</th>
                <th className="p-3">الحالة</th>
                <th className="p-3">الأصناف</th>
              </tr>
            </thead>
            <tbody>
              {(!invoices || invoices.items.length === 0) && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-500">
                    {invoices ? "لا توجد فواتير" : "جاري التحميل…"}
                  </td>
                </tr>
              )}
              {invoices?.items.map((invoice) => (
                <Fragment key={invoice.id}>
                  <tr className="border-t border-slate-100">
                    <td className="p-3 font-semibold">
                      <button
                        type="button"
                        className="text-blue-700 hover:underline"
                        onClick={() => void toggleInvoice(invoice.id)}
                      >
                        #{invoice.number}
                      </button>
                    </td>
                    <td className="p-3">{invoice.invoice_date}</td>
                    <td className="p-3">
                      {invoice.kind === "products" ? "منتجات" : "هواتف"}
                    </td>
                    <td className="p-3">{money(invoice.total)}</td>
                    <td className="p-3">
                      <StatusBadge status={invoice.status} />
                    </td>
                    <td className="p-3">
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-9 px-3 text-sm"
                        onClick={() => void toggleInvoice(invoice.id)}
                      >
                        {openInvoice === invoice.id ? "إخفاء" : "عرض"}
                      </Button>
                    </td>
                  </tr>
                  {openInvoice === invoice.id && (
                    <tr className="bg-slate-50">
                      <td colSpan={6} className="p-3">
                        {!itemsByInvoice[invoice.id] ? (
                          invoiceErrors[invoice.id] ? (
                            <div className="flex items-center gap-3 text-red-700">
                              <span>{invoiceErrors[invoice.id]}</span>
                              <Button
                                type="button"
                                variant="ghost"
                                className="h-9 px-3 text-sm"
                                onClick={() => void loadInvoiceItems(invoice.id)}
                              >
                                إعادة المحاولة
                              </Button>
                            </div>
                          ) : (
                            "جاري التحميل…"
                          )
                        ) : (
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="text-slate-500">
                                <th className="p-2 text-start">الصنف</th>
                                <th className="p-2 text-start">IMEI</th>
                                <th className="p-2 text-start">الكمية</th>
                                <th className="p-2 text-start">سعر الوحدة</th>
                                <th className="p-2 text-start">الإجمالي</th>
                              </tr>
                            </thead>
                            <tbody>
                              {itemsByInvoice[invoice.id]!.map((item) => (
                                <tr key={item.id}>
                                  <td className="p-2">{itemName(item)}</td>
                                  <td className="p-2">
                                    {item.imei ? (
                                      <span dir="ltr">{item.imei}</span>
                                    ) : (
                                      "—"
                                    )}
                                  </td>
                                  <td className="p-2">{item.qty}</td>
                                  <td className="p-2">
                                    {money(item.unit_cost)}
                                  </td>
                                  <td className="p-2">
                                    {money(item.line_total)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </Table>
          {invoices && (
            <Pager
              page={invoicePage}
              total={invoices.total}
              onChange={setInvoicePage}
            />
          )}
        </Card>
      )}

      {tab === "products" && (
        <Card>
          <Table>
            <thead>
              <tr>
                <th className="p-3">المنتج</th>
                <th className="p-3">إجمالي الكمية</th>
                <th className="p-3">إجمالي التكلفة</th>
                <th className="p-3">عدد الفواتير</th>
                <th className="p-3">آخر سعر تكلفة</th>
                <th className="p-3">آخر شراء</th>
              </tr>
            </thead>
            <tbody>
              {(!products || products.length === 0) && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-500">
                    {products ? "لا توجد أصناف" : "جاري التحميل…"}
                  </td>
                </tr>
              )}
              {products?.map((row) => (
                <tr key={row.product_id} className="border-t border-slate-100">
                  <td className="p-3 font-semibold">{row.name}</td>
                  <td className="p-3">{row.total_qty}</td>
                  <td className="p-3">{money(row.total_cost)}</td>
                  <td className="p-3">{row.invoice_count}</td>
                  <td className="p-3">{money(row.last_unit_cost)}</td>
                  <td className="p-3">{row.last_invoice_date}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      {tab === "phones" && (
        <Card>
          <div className="mb-4 max-w-sm">
            <Field label="بحث">
              <Input
                placeholder="IMEI أو الموديل أو الماركة"
                value={phoneSearch}
                onChange={(event) => {
                  setPhoneSearch(event.target.value);
                  setPhonePage(1);
                }}
              />
            </Field>
          </div>
          <Table>
            <thead>
              <tr>
                <th className="p-3">الهاتف</th>
                <th className="p-3">IMEI</th>
                <th className="p-3">التكلفة</th>
                <th className="p-3">الفاتورة</th>
                <th className="p-3">التاريخ</th>
                <th className="p-3">حالة الهاتف</th>
              </tr>
            </thead>
            <tbody>
              {(!phones || phones.items.length === 0) && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-500">
                    {phones ? "لا توجد هواتف" : "جاري التحميل…"}
                  </td>
                </tr>
              )}
              {phones?.items.map((row) => (
                <tr key={row.phone_id} className="border-t border-slate-100">
                  <td className="p-3">
                    <div className="font-semibold">
                      {row.brand} {row.model}
                    </div>
                    <div className="text-xs text-slate-500">
                      {[row.storage, row.color].filter(Boolean).join(" · ")}
                    </div>
                  </td>
                  <td className="p-3">
                    <span dir="ltr">{row.imei}</span>
                  </td>
                  <td className="p-3">{money(row.unit_cost)}</td>
                  <td className="p-3">
                    #{row.invoice_number}{" "}
                    {row.invoice_status === "void" && (
                      <span className="text-xs text-red-600">(ملغاة)</span>
                    )}
                  </td>
                  <td className="p-3">{row.invoice_date}</td>
                  <td className="p-3">
                    {PHONE_STATUS[row.status] ?? row.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
          {phones && (
            <Pager
              page={phonePage}
              total={phones.total}
              onChange={setPhonePage}
            />
          )}
        </Card>
      )}
    </div>
  );
}
