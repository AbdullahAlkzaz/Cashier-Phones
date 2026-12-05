import { useEffect, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { api } from "../../lib/api";
import { Button, Card, Money } from "../../components/ui";

type Position = {
  cash: number;
  stock_cost: number;
  receivables: number;
  payables: number;
  net: number;
};

type Source = "cashbox" | "inventory" | "debts";

export function FinancialPositionTab({
  onOpenCashbox,
  onOpenInventory,
  onOpenDebts,
}: {
  onOpenCashbox?: () => void;
  onOpenInventory?: () => void;
  onOpenDebts?: () => void;
}) {
  const [data, setData] = useState<Position | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      setData(await api<Position>("/accounts/financial-position"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر تحميل المركز المالي");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  if (loading && !data) return <Card className="py-8 text-center">جارٍ التحميل...</Card>;
  if (error) return <Card className="py-8 text-center text-red-600">{error}</Card>;
  if (!data) return null;

  const rows: Array<{
    label: string;
    hint: string;
    value: number;
    tone: "default" | "success" | "payable";
    source: Source;
    open?: () => void;
  }> = [
    {
      label: "نقدية في الخزائن والمحافظ",
      hint: "كل حساب ومجموع حركاته",
      value: data.cash,
      tone: "default",
      source: "cashbox",
      open: onOpenCashbox,
    },
    {
      label: "مخزون (بالتكلفة)",
      hint: "القطع المتبقية + الهواتف المتاحة",
      value: data.stock_cost,
      tone: "default",
      source: "inventory",
      open: onOpenInventory,
    },
    {
      label: "لنا عند الناس",
      hint: "ديون العملاء وباقي الصيانة",
      value: data.receivables,
      tone: "success",
      source: "debts",
      open: onOpenDebts,
    },
    {
      label: "علينا للموردين",
      hint: "باقي فواتير الشراء",
      value: -data.payables,
      tone: "payable",
      source: "debts",
      open: onOpenDebts,
    },
  ];

  return (
    <div className="space-y-6">
      <Card className="border-blue-200 bg-blue-50">
        <div className="text-sm font-semibold text-blue-800">صافي المحل الآن</div>
        <div className="mt-2 text-3xl font-bold text-blue-700">
          <Money value={data.net} tone="inherit" />
        </div>
        <div className="mt-2 text-xs text-blue-800">
          النقدية + المخزون + اللي لينا − اللي علينا
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-bold text-slate-900">تفاصيل المركز المالي</h2>
        <p className="mt-1 text-sm text-slate-500">
          الرقم محسوب لحظيًا. اضغط على أي بند لتشوف مصدره.
        </p>
        <div className="mt-3 space-y-2">
          {rows.map((row) => {
            const content = (
              <>
                <div className="min-w-0 text-right">
                  <div className="font-semibold text-slate-900">{row.label}</div>
                  <div className="text-xs text-slate-500">{row.hint}</div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Money value={row.value} tone={row.tone} className="text-lg font-bold" />
                  {row.open && (
                    <ChevronLeft className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  )}
                </div>
              </>
            );
            return row.open ? (
              <button
                key={row.source + row.label}
                type="button"
                onClick={row.open}
                aria-label={`فتح مصدر ${row.label}`}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 text-right transition hover:border-brand hover:bg-slate-50"
              >
                {content}
              </button>
            ) : (
              <div
                key={row.label}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3"
              >
                {content}
              </div>
            );
          })}
        </div>
        <div className="mt-4">
          <Button variant="ghost" className="h-9" disabled={loading} onClick={() => void load()}>
            {loading ? "جاري التحديث…" : "تحديث الأرقام"}
          </Button>
        </div>
      </Card>
    </div>
  );
}
