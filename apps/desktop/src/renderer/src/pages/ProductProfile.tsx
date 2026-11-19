import { useEffect, useState } from "react";
import { formatEGP } from "@cashier/shared";
import { api, ApiRequestError } from "../lib/api";
import { Button, Card, Table } from "../components/ui";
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
const money = (v: number | null) => (v === null ? "—" : formatEGP(v));
const fromTo = (b: unknown, a: unknown) => {
  const before = asNum(b);
  const after = asNum(a);
  if (before === null || before === after) return money(after);
  return `${money(before)} ← ${money(after)}`;
};

function PriceChart({
  cost,
  listed,
  actual,
}: {
  cost: Pt[];
  listed: Pt[];
  actual: Pt[];
}) {
  const all = [...cost, ...listed, ...actual];
  if (all.length < 2)
    return (
      <div className="py-10 text-center text-slate-500">
        لا توجد بيانات كافية للرسم بعد
      </div>
    );
  const W = 720,
    H = 240,
    L = 72,
    R = 16,
    T = 16,
    B = 30;
  let tMin = Math.min(...all.map((p) => p.t));
  let tMax = Math.max(...all.map((p) => p.t));
  if (tMax === tMin) {
    tMin -= 86400000;
    tMax += 86400000;
  }
  const vLo = Math.min(...all.map((p) => p.v));
  const vHi = Math.max(...all.map((p) => p.v));
  const pad = (vHi - vLo || vHi || 100) * 0.1;
  const lo = Math.max(0, vLo - pad);
  const hi = vHi + pad;
  const x = (t: number) => L + ((t - tMin) / (tMax - tMin)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const line = (pts: Pt[]) =>
    pts.map((p, i) => `${i ? "L" : "M"}${x(p.t)} ${y(p.v)}`).join(" ");
  const step = (pts: Pt[]) => {
    if (!pts.length) return "";
    let d = `M${x(pts[0]!.t)} ${y(pts[0]!.v)}`;
    for (let i = 1; i < pts.length; i++)
      d += ` L${x(pts[i]!.t)} ${y(pts[i - 1]!.v)} L${x(pts[i]!.t)} ${y(pts[i]!.v)}`;
    return d + ` L${x(tMax)} ${y(pts[pts.length - 1]!.v)}`;
  };
  const ticks = [0, 1, 2, 3].map((i) => lo + ((hi - lo) * i) / 3);
  return (
    <div dir="ltr">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
        {ticks.map((tk, i) => (
          <g key={i}>
            <line x1={L} x2={W - R} y1={y(tk)} y2={y(tk)} stroke="#E3E7F1" />
            <text
              x={L - 8}
              y={y(tk) + 4}
              textAnchor="end"
              fontSize="11"
              fill="#667089"
            >
              {formatEGP(Math.round(tk))}
            </text>
          </g>
        ))}
        <text x={L} y={H - 8} fontSize="11" fill="#667089">
          {new Date(tMin).toISOString().slice(0, 10)}
        </text>
        <text x={W - R} y={H - 8} textAnchor="end" fontSize="11" fill="#667089">
          {new Date(tMax).toISOString().slice(0, 10)}
        </text>
        <path d={step(listed)} fill="none" stroke="#2F55D4" strokeWidth="2.5" />
        <path d={line(cost)} fill="none" stroke="#D97706" strokeWidth="2.5" />
        {listed.map((p, i) => (
          <circle key={`l${i}`} cx={x(p.t)} cy={y(p.v)} r="4" fill="#2F55D4" />
        ))}
        {cost.map((p, i) => (
          <circle key={`c${i}`} cx={x(p.t)} cy={y(p.v)} r="4" fill="#D97706" />
        ))}
        {actual.map((p, i) => (
          <circle key={`a${i}`} cx={x(p.t)} cy={y(p.v)} r="3" fill="#059669" />
        ))}
      </svg>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card className="!p-5">
      <p className="text-[13px] font-semibold text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-bold text-slate-900">{value}</p>
    </Card>
  );
}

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
  }, [id]);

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
  const livePurchases = data.purchases.filter((p) => p.status !== "void");
  const liveSales = data.sales.filter((s) => s.status !== "void");
  const cost: Pt[] = livePurchases.map((p) => ({
    t: toTime(p.invoice_date),
    v: p.unit_cost,
  }));
  const listed = data.price_changes
    .map((c) => ({ t: toTime(c.at), v: asNum(c.after?.sale_price) }))
    .filter((p): p is Pt => p.v !== null);
  const actual: Pt[] = liveSales.map((s) => ({
    t: toTime(s.invoice_date),
    v: s.unit_price,
  }));
  const soldQty = liveSales.reduce((sum, s) => sum + s.qty, 0);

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
    { key: "purchases", label: "المشتريات", icon: ShoppingCart },
    { key: "sales", label: "المبيعات", icon: CreditCard },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{product.name}</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {TYPES[product.type] ?? product.type} ·{" "}
            {product.category_name || "بدون تصنيف"}
            {product.is_active ? "" : " · غير نشط"}
          </p>
        </div>
        {back}
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Stat label="الرصيد الحالي" value={String(data.balance)} />
        <Stat label="التكلفة الحالية" value={money(product.cost_price)} />
        <Stat label="سعر البيع الحالي" value={money(product.sale_price)} />
        <Stat label="إجمالي المباع" value={String(soldQty)} />
      </div>

      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-5 text-sm text-slate-600">
          <span className="font-bold text-slate-900">رحلة الأسعار</span>
          <span className="inline-flex items-center gap-2">
            <i className="h-2.5 w-2.5 rounded-full bg-[#D97706]" />
            سعر الشراء في كل فاتورة
          </span>
          <span className="inline-flex items-center gap-2">
            <i className="h-2.5 w-2.5 rounded-full bg-brand" />
            سعر البيع المعروض
          </span>
          <span className="inline-flex items-center gap-2">
            <i className="h-2.5 w-2.5 rounded-full bg-[#059669]" />
            سعر البيع الفعلي
          </span>
        </div>
        <PriceChart cost={cost} listed={listed} actual={actual} />
      </Card>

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
                  <th className="p-3">تكلفة الوحدة</th>
                  <th className="p-3">الفاتورة</th>
                </tr>
              </thead>
              <tbody>
                {data.movements.map((m) => (
                  <tr key={m.id} className="border-t">
                    <td className="p-3 text-xs ltr-num">{m.at}</td>
                    <td className="p-3">{REASONS[m.reason] ?? m.reason}</td>
                    <td
                      className={`p-3 font-bold ltr-num ${m.qty_change > 0 ? "text-emerald-700" : m.qty_change < 0 ? "text-red-600" : "text-slate-500"}`}
                    >
                      {m.qty_change > 0 ? `+${m.qty_change}` : m.qty_change}
                    </td>
                    <td className="p-3 ltr-num">{m.balance_after}</td>
                    <td className="p-3">
                      {m.unit_cost ? formatEGP(m.unit_cost) : "—"}
                    </td>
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
                  <th className="p-3">التكلفة</th>
                </tr>
              </thead>
              <tbody>
                {changes.map((c) => (
                  <tr key={c.id} className="border-t">
                    <td className="p-3 text-xs ltr-num">{c.at}</td>
                    <td className="p-3">
                      {c.action === "product.price_set"
                        ? "تسعير أولي"
                        : "تعديل"}
                    </td>
                    <td className="p-3">
                      {fromTo(c.before?.sale_price, c.after?.sale_price)}
                    </td>
                    <td className="p-3">
                      {fromTo(c.before?.cost_price, c.after?.cost_price)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}

      {tab === "purchases" && (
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
                {purchaseRows.map((p) => (
                  <tr
                    key={p.id}
                    className={`border-t ${p.status === "void" ? "text-slate-400 line-through" : ""}`}
                  >
                    <td className="p-3 ltr-num">{dateOf(p.invoice_date)}</td>
                    <td className="p-3 ltr-num">#{p.number}</td>
                    <td className="p-3">{p.supplier_name || "—"}</td>
                    <td className="p-3 ltr-num">{p.qty}</td>
                    <td className="p-3">{formatEGP(p.unit_cost)}</td>
                    <td
                      className={`p-3 font-semibold ${p.diff === null || p.diff === 0 ? "text-slate-500" : p.diff > 0 ? "text-red-600" : "text-emerald-700"}`}
                    >
                      {p.diff === null
                        ? "—"
                        : p.diff === 0
                          ? "بدون تغيير"
                          : p.diff > 0
                            ? `▲ أغلى بـ ${formatEGP(p.diff)}`
                            : `▼ أرخص بـ ${formatEGP(-p.diff)}`}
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
                  <th className="p-3">التكلفة وقتها</th>
                  <th className="p-3">ربح الوحدة</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((s) => (
                  <tr
                    key={s.id}
                    className={`border-t ${s.status === "void" ? "text-slate-400 line-through" : ""}`}
                  >
                    <td className="p-3 ltr-num">{dateOf(s.invoice_date)}</td>
                    <td className="p-3 ltr-num">#{s.number}</td>
                    <td className="p-3 ltr-num">{s.qty}</td>
                    <td className="p-3">{formatEGP(s.unit_price)}</td>
                    <td className="p-3">{formatEGP(s.unit_cost)}</td>
                    <td
                      className={`p-3 font-semibold ${s.unit_price - s.unit_cost >= 0 ? "text-emerald-700" : "text-red-600"}`}
                    >
                      {formatEGP(s.unit_price - s.unit_cost)}
                    </td>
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
