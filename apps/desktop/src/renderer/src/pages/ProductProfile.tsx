import { useEffect, useState } from "react";
import { ProductHeader } from "./ProductHeader";
import type { Product } from "./InventoryPage";
import { api, ApiRequestError } from "../lib/api";
import {
  Button,
  Card,
  ChartCard,
  CHART_PALETTE,
  LineAreaChart,
  Money,
  StatCard,
  Table,
  type ChartSeries,
  type Period,
} from "../components/ui";
import { usePermissions } from "../lib/usePermissions";
import { Tabs, type TabItem } from "../components/Tabs";
import {
  ArrowLeftRight,
  ArrowRight,
  CreditCard,
  ShoppingCart,
  Tag,
} from "lucide-react";

type Movement = {
  id: number;
  qty_change: number;
  reason: string;
  unit_cost: number | null;
  at: string;
  invoice_number: number | null;
  balance_after: number;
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
type Profile = {
  product: {
    id: number;
    name: string;
    type: string;
    category_name?: string | null;
    cost_price: number;
    sale_price: number;
    is_active: number;
  };
  balance: number;
  movements: Movement[];
  purchases: Purchase[];
  sales: Sale[];
  price_changes: PriceChange[];
};
type Pt = { t: number; v: number };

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
const toTime = (s: string) =>
  new Date(
    s.includes(" ") ? `${s.replace(" ", "T")}Z` : `${s}T00:00:00`,
  ).getTime();
const dateOf = (s: string) => s.slice(0, 10);
const asNum = (v: unknown) => (typeof v === "number" ? v : null);
const money = (v: number | null) => (v === null ? "—" : <Money value={v} />);
const fromTo = (b: unknown, a: unknown) => {
  const before = asNum(b);
  const after = asNum(a);
  if (before === null || before === after) return money(after);
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {money(before)} ← {money(after)}
    </span>
  );
};

const None = ({ text }: { text: string }) => (
  <div className="py-8 text-center text-slate-500">{text}</div>
);

export function ProductProfile({
  id,
  onBack,
}: {
  id: number;
  onBack: () => void;
}) {
  const [data, setData] = useState<Profile | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("movements");
  const [rev, setRev] = useState(0);
  const [period, setPeriod] = useState<Period>("all");
  const { can } = usePermissions();
  const canViewCost = can("view.cost");
  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    api<Profile>(`/products/${id}/profile`)
      .then((d) => {
        if (active) setData(d);
      })
      .catch((e) => {
        if (active)
          setError(
            e instanceof ApiRequestError
              ? e.messageAr
              : "تعذر تحميل بيانات المنتج",
          );
      });
    return () => {
      active = false;
    };
  }, [id, rev]);

  const back = (
    <Button type="button" variant="ghost" onClick={onBack}>
      <ArrowRight className="me-2 h-4 w-4" aria-hidden="true" />
      رجوع
    </Button>
  );
  if (error)
    return (
      <div className="space-y-4">
        {back}
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-700"
        >
          {error}
        </div>
      </div>
    );
  if (!data)
    return (
      <div className="space-y-4">
        {back}
        <None text="جاري التحميل…" />
      </div>
    );

  const { product } = data;
  const liveSales = data.sales.filter((s) => s.status !== "void");
  const cost: Pt[] = canViewCost
    ? data.purchases
        .filter((p) => p.status !== "void")
        .map((p) => ({ t: toTime(p.invoice_date), v: p.unit_cost }))
    : [];
  const listed = data.price_changes
    .map((c) => ({ t: toTime(c.at), v: asNum(c.after?.sale_price) }))
    .filter((p): p is Pt => p.v !== null);
  const actual: Pt[] = liveSales.map((s) => ({
    t: toTime(s.invoice_date),
    v: s.unit_price,
  }));
  const soldQty = liveSales.reduce((sum, s) => sum + s.qty, 0);

  // الفترة تُقاس من آخر نقطة موجودة، لا من تاريخ الجهاز، حتى تبقى النتيجة ثابتة.
  const allPrices = [...cost, ...listed, ...actual];
  const lastTime = allPrices.length ? Math.max(...allPrices.map((p) => p.t)) : 0;
  const from =
    period === "week"
      ? lastTime - 7 * 86400000
      : period === "month"
        ? lastTime - 30 * 86400000
        : -Infinity;
  const inPeriod = (p: Pt) => p.t >= from;
  const series: ChartSeries[] = [
    ...(canViewCost
      ? [
          {
            id: "cost",
            label: "سعر الشراء في كل فاتورة",
            points: cost.filter(inPeriod),
            color: CHART_PALETTE.tertiary,
            dash: "2 4",
          },
        ]
      : []),
    {
      id: "listed",
      label: "سعر البيع المعروض",
      points: listed.filter(inPeriod),
      color: CHART_PALETTE.primary,
    },
    {
      id: "actual",
      label: "سعر البيع الفعلي",
      points: actual.filter(inPeriod),
      color: CHART_PALETTE.secondary,
      dash: "7 5",
    },
  ];
  const visiblePrices = series.flatMap((s) => s.points);
  const highest = visiblePrices.length
    ? Math.max(...visiblePrices.map((p) => p.v))
    : null;
  const lowest = visiblePrices.length
    ? Math.min(...visiblePrices.map((p) => p.v))
    : null;
  const latest = visiblePrices.length
    ? visiblePrices.reduce((a, b) => (b.t > a.t ? b : a)).v
    : null;

  let prev: number | null = null;
  const purchaseRows = data.purchases
    .map((p) => {
      const diff =
        prev === null || p.status === "void" ? null : p.unit_cost - prev;
      if (p.status !== "void") prev = p.unit_cost;
      return { ...p, diff };
    })
    .reverse();
  const changes = [...data.price_changes].reverse();
  const sales = [...data.sales].reverse();

  const tabs: TabItem[] = [
    { key: "movements", label: "حركات المنتج", icon: ArrowLeftRight },
    { key: "prices", label: "تغيّرات السعر", icon: Tag },
    ...(canViewCost
      ? [{ key: "purchases", label: "المشتريات", icon: ShoppingCart }]
      : []),
    { key: "sales", label: "المبيعات", icon: CreditCard },
  ];

  return (
    <div className="space-y-6">
      <ProductHeader
        product={product as unknown as Product}
        onChanged={() => setRev((r) => r + 1)}
        back={back}
      />

      <div className={`grid gap-4 ${canViewCost ? "md:grid-cols-4" : "md:grid-cols-3"}`}>
        <StatCard label="الرصيد الحالي" value={data.balance} />
        {canViewCost && (
          <StatCard label="التكلفة الحالية" value={money(product.cost_price)} />
        )}
        <StatCard label="سعر البيع الحالي" value={money(product.sale_price)} featured />
        <StatCard label="إجمالي المباع" value={soldQty} />
      </div>

      <ChartCard
        title="رحلة الأسعار"
        period={period}
        onPeriodChange={setPeriod}
        empty={visiblePrices.length < 2}
        emptyText="لا توجد نقاط كافية لرحلة الأسعار في هذه الفترة بعد"
        legend={series.map((s, i) => (
          <span key={`legend-${s.id}-${i}`} className="inline-flex items-center gap-2">
            <svg width="24" height="8" aria-hidden="true">
              <line
                x1="0"
                y1="4"
                x2="24"
                y2="4"
                stroke={s.color ?? CHART_PALETTE.primary}
                strokeWidth="2.5"
                strokeDasharray={s.dash}
              />
            </svg>
            {s.label}
          </span>
        ))}
      >
        <div className="mb-4 flex flex-wrap gap-x-6 gap-y-2 rounded-xl bg-surface p-3 text-sm text-slate-600">
          <span>أعلى سعر <strong className="text-slate-900">{money(highest)}</strong></span>
          <span>أقل سعر <strong className="text-slate-900">{money(lowest)}</strong></span>
          <span>آخر سعر <strong className="text-slate-900">{money(latest)}</strong></span>
        </div>
        <LineAreaChart series={series.filter((s) => s.points.length > 0)} />
      </ChartCard>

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
                {data.movements.map((m, i) => (
                  <tr key={`movement-${m.id}-${i}`} className="border-t">
                    <td className="p-3 text-xs ltr-num">{m.at}</td>
                    <td className="p-3">{REASONS[m.reason] ?? m.reason}</td>
                    <td
                      className={`p-3 font-bold ltr-num ${m.qty_change > 0 ? "text-emerald-700" : m.qty_change < 0 ? "text-red-600" : "text-slate-500"}`}
                    >
                      {m.qty_change > 0 ? `+${m.qty_change}` : m.qty_change}
                    </td>
                    <td className="p-3 ltr-num">{m.balance_after}</td>
                    {canViewCost && (
                      <td className="p-3">
                        {m.unit_cost ? <Money value={m.unit_cost} /> : "—"}
                      </td>
                    )}
                    <td className="p-3 ltr-num">
                      {m.invoice_number ? `#${m.invoice_number}` : "—"}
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
                {changes.map((c, i) => (
                  <tr key={`change-${c.id}-${i}`} className="border-t">
                    <td className="p-3 text-xs ltr-num">{c.at}</td>
                    <td className="p-3">
                      {c.action === "product.price_set"
                        ? "تسعير أولي"
                        : "تعديل"}
                    </td>
                    <td className="p-3">
                      {fromTo(c.before?.sale_price, c.after?.sale_price)}
                    </td>
                    {canViewCost && (
                      <td className="p-3">
                        {fromTo(c.before?.cost_price, c.after?.cost_price)}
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
                {purchaseRows.map((p, i) => (
                  <tr
                    key={`purchase-${p.id}-${i}`}
                    className={`border-t ${p.status === "void" ? "text-slate-400 line-through" : ""}`}
                  >
                    <td className="p-3 ltr-num">{dateOf(p.invoice_date)}</td>
                    <td className="p-3 ltr-num">#{p.number}</td>
                    <td className="p-3">{p.supplier_name || "—"}</td>
                    <td className="p-3 ltr-num">{p.qty}</td>
                    <td className="p-3"><Money value={p.unit_cost} /></td>
                    <td
                      className={`p-3 font-semibold ${p.diff === null || p.diff === 0 ? "text-slate-500" : p.diff > 0 ? "text-red-600" : "text-emerald-700"}`}
                    >
                      {p.diff === null
                        ? "—"
                        : p.diff === 0
                          ? "بدون تغيير"
                          : p.diff > 0
                            ? (
                              <span>
                                ▲ أغلى بـ <Money value={p.diff} tone="inherit" />
                              </span>
                            )
                            : (
                              <span>
                                ▼ أرخص بـ <Money value={-p.diff} tone="inherit" />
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
                {sales.map((s, i) => (
                  <tr
                    key={`sale-${s.id}-${i}`}
                    className={`border-t ${s.status === "void" ? "text-slate-400 line-through" : ""}`}
                  >
                    <td className="p-3 ltr-num">{dateOf(s.invoice_date)}</td>
                    <td className="p-3 ltr-num">#{s.number}</td>
                    <td className="p-3 ltr-num">{s.qty}</td>
                    <td className="p-3"><Money value={s.unit_price} /></td>
                    {canViewCost && <td className="p-3"><Money value={s.unit_cost} /></td>}
                    {canViewCost && (
                      <td
                        className={`p-3 font-semibold ${s.unit_price - s.unit_cost >= 0 ? "text-emerald-700" : "text-red-600"}`}
                      >
                        <Money value={s.unit_price - s.unit_cost} tone="inherit" />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}
    </div>
  );
}
