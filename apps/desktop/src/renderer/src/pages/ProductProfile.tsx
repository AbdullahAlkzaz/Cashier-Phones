import { useEffect, useState } from "react";
import {
  ArrowRight,
  MoreHorizontal,
  Package,
  Pencil,
  CreditCard,
  ShoppingCart,
  ArrowLeftRight,
  Tag,
} from "lucide-react";
import { api, ApiRequestError } from "../lib/api";
import { usePermissions } from "../lib/usePermissions";
import { Tabs, type TabItem } from "../components/Tabs";
import {
  arabicDate,
  arabicDateTime,
  Button,
  Card,
  ChartCard,
  CHART_PALETTE,
  IconButton,
  LineAreaChart,
  Money,
  StatCard,
  Table,
  type ChartSeries,
  type Period,
} from "../components/ui";
import { ProductForm, type Category, type Product } from "./InventoryPage";

type Movement = {
  id: number;
  qty_change: number;
  reason: string;
  unit_cost: number | null;
  at: string;
  invoice_number: number | null;
  original_invoice_number?: number | null;
  balance_after: number;
  ref_type?: string | null;
  ref_id?: number | null;
};
type Purchase = {
  id: number;
  number: number;
  invoice_date: string;
  status: string;
  qty: number;
  unit_cost: number;
  supplier_name: string | null;
};
type Sale = {
  id: number;
  number: number;
  invoice_date: string;
  status: string;
  qty: number;
  unit_price: number;
  unit_cost: number;
};
type PriceChange = {
  id: number;
  at: string;
  action: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};
type ProductView = {
  id: number;
  name: string;
  type: string;
  sku?: string | null;
  barcode?: string | null;
  category_id?: number | null;
  category_name?: string | null;
  cost_price: number;
  sale_price: number;
  min_qty?: number;
  is_active: number;
  created_at?: string | null;
};
type Profile = {
  product: ProductView;
  balance: number;
  movements: Movement[];
  purchases: Purchase[];
  sales: Sale[];
  price_changes: PriceChange[];
};
type Pt = { t: number; v: number };
type InvoiceDialog = {
  kind: "purchase" | "sale";
  id: number;
  number: number;
  detail: Record<string, unknown> | null;
  error: string;
};
type InvoiceItem = {
  product_name?: string;
  description?: string;
  phone_brand?: string;
  phone_model?: string;
  qty?: number;
  unit_price?: number;
  unit_cost?: number;
  line_total?: number;
};

const REASONS: Record<string, string> = {
  purchase: "شراء",
  sale: "بيع",
  purchase_void: "إلغاء شراء",
  sale_void: "إلغاء بيع",
  sale_return: "مرتجع بيع",
  purchase_return: "مرتجع شراء",
  repair_use: "استخدام في صيانة",
  adjustment: "تسوية",
  stocktake: "جرد",
};
const TYPES: Record<string, string> = {
  accessory: "إكسسوار",
  spare_part: "قطعة غيار",
};
const DAY = 86_400_000;
const toTime = (value: string) => {
  const raw = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value;
  const withZone = /[Zz]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : `${raw}Z`;
  const time = new Date(withZone).getTime();
  return Number.isNaN(time) ? 0 : time;
};
const dateOf = (value: string) => value.slice(0, 10);
const asNum = (value: unknown) => (typeof value === "number" ? value : null);
const money = (value: number | null) => (value === null ? "—" : <Money value={value} />);
const fromTo = (before: unknown, after: unknown) => {
  const oldValue = asNum(before);
  const next = asNum(after);
  if (oldValue === null || oldValue === next) return money(next);
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {money(oldValue)} ← {money(next)}
    </span>
  );
};
const None = ({ text }: { text: string }) => (
  <div className="py-8 text-center text-slate-500">{text}</div>
);
const stockStatus = (balance: number, minimum: number) => {
  if (balance <= 0) return { label: "نفد", className: "bg-red-50 text-red-700" };
  if (balance <= minimum) return { label: "منخفض", className: "bg-amber-50 text-amber-700" };
  return { label: "متوفر", className: "bg-emerald-50 text-emerald-700" };
};
const errorText = (error: unknown) =>
  error instanceof ApiRequestError ? error.messageAr : "تعذر إتمام الطلب";

export function ProductProfile({ id, onBack }: { id: number; onBack: () => void }) {
  const [data, setData] = useState<Profile | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState("movements");
  const [rev, setRev] = useState(0);
  const [period, setPeriod] = useState<Period>("all");
  const [editing, setEditing] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmToggle, setConfirmToggle] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");
  const [invoice, setInvoice] = useState<InvoiceDialog | null>(null);
  const { can } = usePermissions();
  const canViewCost = can("view.cost");
  const canManage = can("action.product.manage");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api<Profile>(`/products/${id}/profile`)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((cause: unknown) => {
        if (active) setError(errorText(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, rev]);

  useEffect(() => {
    void api<Category[]>("/categories")
      .then(setCategories)
      .catch(() => setCategories([]));
  }, []);

  function reload() {
    window.dispatchEvent(new Event("inventory-changed"));
    setRev((value) => value + 1);
  }

  async function toggleActive(active: boolean) {
    setSaving(true);
    setActionError("");
    try {
      await api(`/products/${id}/${active ? "activate" : "deactivate"}`, { method: "POST" });
      setConfirmToggle(false);
      reload();
    } catch (cause) {
      setActionError(errorText(cause));
    } finally {
      setSaving(false);
    }
  }

  async function openInvoice(
    kind: "purchase" | "sale",
    invoiceId: number,
    number: number,
  ) {
    setInvoice({ kind, id: invoiceId, number, detail: null, error: "" });
    try {
      const detail = await api<Record<string, unknown>>(
        `/${kind === "purchase" ? "purchases" : "sales"}/${invoiceId}`,
      );
      setInvoice({ kind, id: invoiceId, number, detail, error: "" });
    } catch (cause) {
      setInvoice({ kind, id: invoiceId, number, detail: null, error: errorText(cause) });
    }
  }

  const back = (
    <IconButton
      type="button"
      icon={ArrowRight}
      label="رجوع"
      onClick={onBack}
    />
  );
  if (error && !data)
    return (
      <div className="space-y-4">
        {back}
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-700">
          <p>{error}</p>
          <Button type="button" variant="ghost" className="mt-3 h-9 px-3 text-sm" onClick={reload}>
            إعادة المحاولة
          </Button>
        </div>
      </div>
    );
  if (!data)
    return (
      <div className="space-y-4" data-testid="product-profile-skeleton">
        {back}
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="space-y-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-xl bg-slate-100" />
            ))}
          </div>
        </div>
      </div>
    );

  const { product } = data;
  const minimum = product.min_qty ?? 0;
  const stock = stockStatus(data.balance, minimum);
  const liveSales = data.sales.filter((sale) => sale.status !== "void");
  const cost: Pt[] = canViewCost
    ? data.purchases
        .filter((purchase) => purchase.status !== "void")
        .map((purchase) => ({ t: toTime(purchase.invoice_date), v: purchase.unit_cost }))
    : [];
  const listed: Pt[] = data.price_changes
    .map((change) => ({ t: toTime(change.at), v: asNum(change.after?.sale_price) }))
    .filter((point): point is Pt => point.v !== null);
  const actual: Pt[] = liveSales.map((sale) => ({
    t: toTime(sale.invoice_date),
    v: sale.unit_price,
  }));

  // الفترة تُقاس من آخر نقطة موجودة، لا من تاريخ الجهاز، حتى تبقى النتيجة ثابتة.
  const allPrices = [...cost, ...listed, ...actual];
  const lastTime = allPrices.length ? Math.max(...allPrices.map((point) => point.t)) : 0;
  const from =
    period === "week" ? lastTime - 7 * DAY : period === "month" ? lastTime - 30 * DAY : -Infinity;
  const inPeriod = (point: Pt) => point.t >= from;
  const series: ChartSeries[] = [
    {
      id: "listed",
      label: "سعر البيع المعروض",
      points: listed.filter(inPeriod),
      color: CHART_PALETTE.primary,
      style: "step",
    },
    ...(canViewCost
      ? [
          {
            id: "cost",
            label: "سعر الشراء في كل فاتورة",
            points: cost.filter(inPeriod),
            color: CHART_PALETTE.tertiary,
            style: "dots" as const,
            markerSize: 5,
          },
        ]
      : []),
    {
      id: "actual",
      label: "سعر البيع الفعلي",
      points: actual.filter(inPeriod),
      color: CHART_PALETTE.secondary,
      style: "dots",
      markerSize: 3,
    },
  ];
  const visiblePrices = series.flatMap((item) => item.points);
  const highest = visiblePrices.length ? Math.max(...visiblePrices.map((p) => p.v)) : null;
  const lowest = visiblePrices.length ? Math.min(...visiblePrices.map((p) => p.v)) : null;
  const latest = visiblePrices.length
    ? visiblePrices.reduce((a, b) => (b.t > a.t ? b : a)).v
    : null;
  const recentSales = liveSales.filter((sale) => toTime(sale.invoice_date) >= lastTime - 30 * DAY);
  const recentQty = recentSales.reduce((sum, sale) => sum + sale.qty, 0);
  const recentRevenue = recentSales.reduce((sum, sale) => sum + sale.qty * sale.unit_price, 0);
  const margin = product.sale_price - product.cost_price;
  const marginPercent = product.sale_price ? Math.round((margin * 100) / product.sale_price) : null;
  const marginView = (
    <span
      className={margin < 0 ? "text-red-600" : "text-slate-900"}
      data-testid={margin < 0 ? "negative-margin" : undefined}
    >
      <Money value={margin} tone="inherit" />
      {marginPercent !== null && <span> ({marginPercent}%)</span>}
    </span>
  );

  let previousCost: number | null = null;
  const purchaseRows = data.purchases
    .map((purchase) => {
      const diff = previousCost === null || purchase.status === "void" ? null : purchase.unit_cost - previousCost;
      if (purchase.status !== "void") previousCost = purchase.unit_cost;
      return { ...purchase, diff };
    })
    .reverse();
  const changes = [...data.price_changes].reverse();
  const sales = [...data.sales].reverse();
  const lastPurchase = [...data.purchases].reverse().find((p) => p.status !== "void") ?? null;
  const lastSale = liveSales[liveSales.length - 1] ?? null;
  const firstSeen =
    product.created_at ??
    [...data.movements].map((move) => move.at).sort()[0] ??
    null;

  const invoiceCell = (
    kind: "purchase" | "sale",
    invoiceId: number | null | undefined,
    number: number | null,
  ) => {
    if (!number) return "—";
    if (!invoiceId) return <bdi dir="ltr">#{number}</bdi>;
    return (
      <button
        type="button"
        className="font-semibold text-brand hover:underline"
        aria-label={`فتح الفاتورة #${number}`}
        onClick={() => void openInvoice(kind, invoiceId, number)}
      >
        <bdi dir="ltr">#{number}</bdi>
      </button>
    );
  };

  /** Movement rows name the document type; plain "#N" was ambiguous in a mixed timeline. */
  const movementInvoiceCell = (move: {
    reason?: string | null;
    ref_type?: string | null;
    ref_id?: number | null;
    invoice_number?: number | null;
    original_invoice_number?: number | null;
  }) => {
    const number = move.invoice_number;
    if (!number) return "—";
    const text =
      move.reason === "purchase_return" || move.ref_type === "purchase_return"
        ? "مرتجع شراء"
        : move.reason === "sale_return" || move.ref_type === "sales_return"
          ? "مرتجع بيع"
          : move.reason === "purchase" || move.ref_type === "purchase" || move.ref_type === "purchase_void"
            ? "شراء"
            : "بيع";
    const label = (
      <span className="block">
        <bdi dir="ltr">{`${text} #${number}`}</bdi>
        {move.original_invoice_number ? (
          <span className="mt-0.5 block text-xs text-slate-500">
            من فاتورة <bdi dir="ltr">#{move.original_invoice_number}</bdi>
          </span>
        ) : null}
      </span>
    );
    const kind =
      move.reason === "purchase" || move.reason === "purchase_void" || move.ref_type === "purchase"
        ? "purchase"
        : move.reason === "sale" || move.reason === "sale_void" || move.ref_type === "sale"
          ? "sale"
          : null;
    if (!move.ref_id || !kind) return label;
    return (
      <button
        type="button"
        className="font-semibold text-brand hover:underline"
        aria-label={`فتح ${text} #${number}`}
        onClick={() => void openInvoice(kind, move.ref_id!, number)}
      >
        {label}
      </button>
    );
  };

  const tabs: TabItem[] = [
    { key: "movements", label: "الحركات", icon: ArrowLeftRight },
    { key: "sales", label: "المبيعات", icon: CreditCard },
    ...(canViewCost ? [{ key: "purchases", label: "المشتريات", icon: ShoppingCart }] : []),
    { key: "prices", label: "تغيرات السعر", icon: Tag },
  ];

  return (
    <div className="space-y-6" data-testid="product-profile">
      {(error || loading) && (
        <div
          role={error ? "alert" : "status"}
          className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800"
          data-testid="product-profile-refresh-status"
        >
          <span>{error || "جاري التحديث…"}</span>
          {error && (
            <Button type="button" variant="ghost" className="h-8 px-3 text-xs" onClick={reload}>
              إعادة المحاولة
            </Button>
          )}
        </div>
      )}
      <div className="sticky -top-8 z-20 -mx-8 -mt-8 border-b border-slate-200 bg-surface px-8 pb-4 pt-8">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white">
                <Package className="h-6 w-6 text-slate-400" aria-hidden="true" />
              </div>
              <h1 className="truncate text-2xl font-bold text-slate-900">{product.name}</h1>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
              <span>{TYPES[product.type] ?? product.type}</span>
              <span>·</span>
              <span>{product.category_name || "بدون تصنيف"}</span>
              {product.sku && (
                <>
                  <span>·</span>
                  <bdi dir="ltr">{product.sku}</bdi>
                </>
              )}
              {product.barcode && (
                <>
                  <span>·</span>
                  <bdi dir="ltr">{product.barcode}</bdi>
                </>
              )}
              <span
                className={`rounded-full px-2 py-0.5 font-semibold ${stock.className}`}
                data-testid="stock-badge"
              >
                {stock.label}
              </span>
              {product.is_active !== 1 && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5">غير نشط</span>
              )}
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            {canManage && (
              <IconButton
                type="button"
                icon={Pencil}
                label="تعديل"
                variant="primary"
                onClick={() => setEditing(true)}
              />
            )}
            {canManage && (
              <div className="relative">
                <button
                  type="button"
                  aria-label={`خيارات ${product.name}`}
                  aria-expanded={menuOpen}
                  className="rounded-lg border border-line p-2 text-slate-600 hover:bg-white"
                  onClick={() => setMenuOpen((open) => !open)}
                >
                  <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
                </button>
                {menuOpen && (
                  <div
                    role="menu"
                    className="absolute z-10 mt-2 w-36 rounded-xl border border-slate-200 bg-white p-1 shadow-lg"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      className="block w-full rounded-lg px-3 py-2 text-start text-sm hover:bg-slate-50"
                      onClick={() => {
                        setMenuOpen(false);
                        setEditing(true);
                      }}
                    >
                      تعديل
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="block w-full rounded-lg px-3 py-2 text-start text-sm text-red-700 hover:bg-red-50"
                      onClick={() => {
                        setMenuOpen(false);
                        setConfirmToggle(true);
                      }}
                    >
                      {product.is_active === 1 ? "تعطيل" : "تفعيل"}
                    </button>
                  </div>
                )}
              </div>
            )}
            {back}
          </div>
        </div>
        {actionError && (
          <div role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {actionError}
          </div>
        )}
        {confirmToggle && (
          <div className="mt-3 space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
            <p className="font-semibold">
              {product.is_active === 1 ? "تعطيل المنتج" : "تفعيل المنتج"}: {product.name}
            </p>
            <p className="text-sm text-slate-600">
              المنتج المعطل لا يظهر في فواتير البيع الجديدة، وتظهر حركاته السابقة كما هي.
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="success"
                disabled={saving}
                onClick={() => void toggleActive(product.is_active !== 1)}
              >
                {saving ? "جاري الحفظ…" : product.is_active === 1 ? "تأكيد التعطيل" : "تأكيد التفعيل"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setConfirmToggle(false)}>
                إلغاء
              </Button>
            </div>
          </div>
        )}
        {editing && (
          <ProductForm
            editing={product as unknown as Product}
            categories={categories}
            onDone={async () => {
              setEditing(false);
              reload();
            }}
          />
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard
          label="الرصيد الحالي"
          value={data.balance}
          note={
            <>
              الحد الأدنى <bdi dir="ltr">{minimum}</bdi>
            </>
          }
          className="min-h-[132px]"
        />
        <StatCard
          label="سعر البيع الحالي"
          value={<Money value={product.sale_price} />}
          note="السعر المعروض"
          className="min-h-[132px]"
        />
        {canViewCost && (
          <StatCard
            label="التكلفة الحالية"
            value={<Money value={product.cost_price} />}
            note="آخر تكلفة معروفة"
            className="min-h-[132px]"
          />
        )}
        {canViewCost && (
          <StatCard
            label="هامش الربح"
            value={marginView}
            note="الفرق بين البيع والتكلفة"
            className="min-h-[132px]"
          />
        )}
        <StatCard
          label="إجمالي المباع"
          value={recentQty}
          note={
            <>
              آخر 30 يوم · إيراد <Money value={recentRevenue} tone="inherit" />
            </>
          }
          className="min-h-[132px]"
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_260px]">
        <ChartCard
          title="رحلة الأسعار"
          period={period}
          onPeriodChange={setPeriod}
          empty={visiblePrices.length < 2}
          emptyText="لا توجد تغييرات كافية للرسم"
          summary={
            <span className="flex flex-wrap gap-x-4 gap-y-1">
              <span>أعلى سعر <strong className="text-slate-700">{money(highest)}</strong></span>
              <span>أقل سعر <strong className="text-slate-700">{money(lowest)}</strong></span>
              <span>آخر سعر <strong className="text-slate-700">{money(latest)}</strong></span>
              {visiblePrices.length < 2 && (
                <span>لا توجد نقاط كافية لرحلة الأسعار في هذه الفترة بعد</span>
              )}
            </span>
          }
          legend={
            <>
              {series.map((item) => (
                <span key={item.id} className="inline-flex items-center gap-2">
                  <svg width="24" height="10" aria-hidden="true">
                    {item.style === "dots" ? (
                      <circle cx="12" cy="5" r={item.id === "actual" ? 2 : 3} fill={item.color} />
                    ) : (
                      <line
                        x1="0"
                        y1="5"
                        x2="24"
                        y2="5"
                        stroke={item.color ?? CHART_PALETTE.primary}
                        strokeWidth="2.5"
                        strokeDasharray={item.dash}
                      />
                    )}
                  </svg>
                  {item.label}
                </span>
              ))}
            </>
          }
        >
          <LineAreaChart series={series} compact />
        </ChartCard>
        <Card className="space-y-2 text-xs text-slate-600">
          <h3 className="text-sm font-bold text-slate-900">ملخص سريع</h3>
          {canViewCost && lastPurchase && (
            <p>
              آخر شراء من {lastPurchase.supplier_name || "مورد غير معروف"} بـ{" "}
              <Money value={lastPurchase.unit_cost} tone="inherit" />
            </p>
          )}
          {lastSale && (
            <p>
              آخر بيع {arabicDateTime(lastSale.invoice_date)} ·{" "}
              <Money value={lastSale.unit_price} tone="inherit" />
            </p>
          )}
          {firstSeen && <p>أول ظهور {arabicDate(dateOf(firstSeen))}</p>}
          {!lastPurchase && !lastSale && !firstSeen && <p>لا توجد حركات كافية</p>}
        </Card>
      </div>

      <Tabs tabs={tabs} active={tab} onChange={setTab} />

      {tab === "movements" && (
        <Card>
          {!data.movements.length ? (
            <None text="لا توجد حركات لهذا المنتج" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <th className="p-3">التاريخ</th>
                  <th className="p-3">الحركة</th>
                  <th className="p-3">الكمية</th>
                  <th className="p-3">الرصيد بعدها</th>
                  {canViewCost && <th className="p-3">تكلفة الوحدة</th>}
                  <th className="p-3">الفاتورة</th>
                </tr>
              </thead>
              <tbody>
                {data.movements.map((move) => {
                  return (
                    <tr key={`movement-${move.id}`} className="border-t">
                      <td className="p-3 text-xs">{arabicDateTime(move.at, dateOf(move.at))}</td>
                      <td className="p-3">{REASONS[move.reason] ?? move.reason}</td>
                      <td
                        className={`p-3 font-bold ${move.qty_change > 0 ? "text-emerald-700" : move.qty_change < 0 ? "text-red-600" : "text-slate-500"}`}
                      >
                        {move.qty_change > 0 ? `+${move.qty_change}` : move.qty_change}
                      </td>
                      <td className="p-3 ltr-num">{move.balance_after}</td>
                      {canViewCost && (
                        <td className="p-3">{move.unit_cost ? <Money value={move.unit_cost} /> : "—"}</td>
                      )}
                      <td className="p-3">{movementInvoiceCell(move)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
        </Card>
      )}

      {tab === "sales" && (
        <Card>
          {!sales.length ? (
            <None text="لا توجد مبيعات لهذا المنتج" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <th className="p-3">التاريخ</th>
                  <th className="p-3">الفاتورة</th>
                  <th className="p-3">الكمية</th>
                  <th className="p-3">سعر البيع</th>
                  {canViewCost && <th className="p-3">التكلفة وقتها</th>}
                  {canViewCost && <th className="p-3">ربح الوحدة</th>}
                </tr>
              </thead>
              <tbody>
                {sales.map((sale) => (
                  <tr
                    key={`sale-${sale.id}`}
                    className={`border-t ${sale.status === "void" ? "text-slate-400 line-through" : ""}`}
                  >
                    <td className="p-3 text-xs">{arabicDateTime(sale.invoice_date)}</td>
                    <td className="p-3">{invoiceCell("sale", sale.id, sale.number)}</td>
                    <td className="p-3 font-bold text-red-600">−{sale.qty}</td>
                    <td className="p-3"><Money value={sale.unit_price} /></td>
                    {canViewCost && <td className="p-3"><Money value={sale.unit_cost} /></td>}
                    {canViewCost && (
                      <td
                        className={`p-3 font-semibold ${sale.unit_price - sale.unit_cost >= 0 ? "text-emerald-700" : "text-red-600"}`}
                      >
                        <Money value={sale.unit_price - sale.unit_cost} tone="inherit" />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}

      {tab === "purchases" && canViewCost && (
        <Card>
          {!purchaseRows.length ? (
            <None text="لا توجد مشتريات لهذا المنتج" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <th className="p-3">التاريخ</th>
                  <th className="p-3">الفاتورة</th>
                  <th className="p-3">المورد</th>
                  <th className="p-3">الكمية</th>
                  <th className="p-3">سعر الوحدة</th>
                  <th className="p-3">مقارنة بآخر شراء</th>
                </tr>
              </thead>
              <tbody>
                {purchaseRows.map((purchase) => (
                  <tr
                    key={`purchase-${purchase.id}`}
                    className={`border-t ${purchase.status === "void" ? "text-slate-400 line-through" : ""}`}
                  >
                    <td className="p-3 text-xs">{arabicDateTime(purchase.invoice_date)}</td>
                    <td className="p-3">{invoiceCell("purchase", purchase.id, purchase.number)}</td>
                    <td className="p-3">{purchase.supplier_name || "—"}</td>
                    <td className="p-3 font-bold text-emerald-700">+{purchase.qty}</td>
                    <td className="p-3"><Money value={purchase.unit_cost} /></td>
                    <td
                      className={`p-3 font-semibold ${purchase.diff === null || purchase.diff === 0 ? "text-slate-500" : purchase.diff > 0 ? "text-red-600" : "text-emerald-700"}`}
                    >
                      {purchase.diff === null
                        ? "—"
                        : purchase.diff === 0
                          ? "بدون تغيير"
                          : purchase.diff > 0
                            ? (
                              <span>
                                ▲ أغلى بـ <Money value={purchase.diff} tone="inherit" />
                              </span>
                            )
                            : (
                              <span>
                                ▼ أرخص بـ <Money value={-purchase.diff} tone="inherit" />
                              </span>
                            )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}

      {tab === "prices" && (
        <Card>
          {!changes.length ? (
            <None text="لا توجد تغييرات مسجلة على سعر هذا المنتج" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <th className="p-3">التاريخ</th>
                  <th className="p-3">النوع</th>
                  <th className="p-3">سعر البيع</th>
                  {canViewCost && <th className="p-3">التكلفة</th>}
                </tr>
              </thead>
              <tbody>
                {changes.map((change) => (
                  <tr key={`change-${change.id}`} className="border-t">
                    <td className="p-3 text-xs">{arabicDateTime(change.at, dateOf(change.at))}</td>
                    <td className="p-3">
                      {change.action === "product.price_set" ? "تسعير أولي" : "تعديل"}
                    </td>
                    <td className="p-3">{fromTo(change.before?.sale_price, change.after?.sale_price)}</td>
                    {canViewCost && (
                      <td className="p-3">{fromTo(change.before?.cost_price, change.after?.cost_price)}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}

      {invoice && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`الفاتورة #${invoice.number}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
        >
          <div className="max-h-[80vh] w-full max-w-lg overflow-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-lg font-bold">الفاتورة #{invoice.number}</h2>
              <IconButton icon={ArrowRight} label="إغلاق" onClick={() => setInvoice(null)} />
            </div>
            {invoice.error ? (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                {invoice.error}
              </div>
            ) : !invoice.detail ? (
              <div role="status" className="py-8 text-center text-slate-500">جاري تحميل الفاتورة…</div>
            ) : (
              <div className="space-y-3 text-sm">
                <p className="text-slate-600">
                  {arabicDateTime(
                    typeof invoice.detail.invoice_date === "string"
                      ? invoice.detail.invoice_date
                      : null,
                  )}
                </p>
                {Array.isArray(invoice.detail.items) && (
                  <Table>
                    <thead>
                      <tr>
                        <th className="p-2">الصنف</th>
                        <th className="p-2">الكمية</th>
                        <th className="p-2">المبلغ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(invoice.detail.items as InvoiceItem[]).map((item, index) => {
                        const label =
                          item.product_name ||
                          item.description ||
                          [item.phone_brand, item.phone_model].filter(Boolean).join(" ") ||
                          "صنف";
                        const amount =
                          item.line_total ??
                          (item.qty ?? 0) * (item.unit_price ?? item.unit_cost ?? 0);
                        return (
                          <tr key={`invoice-item-${index}`} className="border-t">
                            <td className="p-2">{label}</td>
                            <td className="p-2">{item.qty ?? 0}</td>
                            <td className="p-2"><Money value={amount} /></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </Table>
                )}
                {typeof invoice.detail.total === "number" && (
                  <p className="font-bold">
                    الإجمالي <Money value={invoice.detail.total} />
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
