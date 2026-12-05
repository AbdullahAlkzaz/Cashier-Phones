import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { usePermissions } from "../../lib/usePermissions";
import { Button, Card, Money, arabicDateShort, cairoDay } from "../../components/ui";
import { PartyPaymentDialog } from "../../components/PartyPaymentDialog";
import { PhoneNumber } from "../../components/PhoneNumber";

type CustomerDebt = {
  id: number;
  name: string;
  phone: string | null;
  remaining: number;
  oldest_doc_date: string | null;
};

type SupplierDebt = {
  id: number;
  name: string;
  phone: string | null;
  remaining: number;
  oldest_invoice_date: string | null;
  next_due_date: string | null;
};

type RepairDebt = {
  id: number;
  number: number;
  customer_name: string;
  customer_phone: string;
  remaining: number;
  status?: "received" | "in_progress" | "ready" | "delivered" | "cancelled";
  price_basis?: "final" | "estimate";
};

const REPAIR_STATUS_LABEL: Record<string, string> = {
  received: "مستلمة",
  in_progress: "تحت الصيانة",
  ready: "جاهزة للتسليم",
  delivered: "مسلّمة",
};

type DebtsResult = {
  customers: { items: CustomerDebt[]; page: number; page_size: number; total: number };
  suppliers: SupplierDebt[];
  suppliers_visible: boolean;
  repairs: RepairDebt[];
  totals: { receivables: number; payables: number };
};

const PAGE_SIZE = 10;

/** Display only: piasters -> pounds, no ".00", Western digits. */
function egp(piasters: number): string {
  const pounds = piasters / 100;
  return `${pounds.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ج.م`;
}

/** Arabic count for days: يوم واحد / يومين / 3-10 أيام / 11+ يوم. */
function daysText(n: number): string {
  if (n === 1) return "يوم واحد";
  if (n === 2) return "يومين";
  if (n >= 3 && n <= 10) return `${n} أيام`;
  return `${n} يوم`;
}

function daysSince(date: string | null, today = cairoDay()): number | null {
  if (!date) return null;
  const parse = (value: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    return match
      ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
      : Number.NaN;
  };
  const from = parse(date.slice(0, 10));
  const to = parse(today);
  if (Number.isNaN(from) || Number.isNaN(to)) return null;
  return Math.max(0, Math.floor((to - from) / 86_400_000));
}

function oldestDate(values: Array<string | null>): string | null {
  const dates = values.filter((value): value is string => Boolean(value)).sort();
  return dates[0] ?? null;
}

function PartyButton({
  name,
  phone,
  onClick,
}: {
  name: string;
  phone?: string | null;
  onClick: () => void;
}) {
  return (
    <div className="text-right">
      <button
        type="button"
        onClick={onClick}
        className="font-semibold text-slate-900 hover:text-brand hover:underline"
      >
        {name}
      </button>
      {phone ? (
        <div className="mt-0.5">
          <PhoneNumber value={phone} className="text-xs font-normal" showCall={false} />
        </div>
      ) : null}
    </div>
  );
}

function AgeLine({ date }: { date: string | null }) {
  const days = daysSince(date);
  if (days === null) return null;
  return <div className="text-xs text-slate-500">أقدم دين من {daysText(days)}</div>;
}

function Pager({
  page,
  pages,
  onChange,
}: {
  page: number;
  pages: number;
  onChange: (page: number) => void;
}) {
  if (pages <= 1) return null;
  return (
    <div className="mt-4 flex items-center justify-between text-sm">
      <span>
        صفحة {page} من {pages}
      </span>
      <div className="flex gap-2">
        <Button
          variant="ghost"
          className="h-8 px-3"
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
        >
          السابق
        </Button>
        <Button
          variant="ghost"
          className="h-8 px-3"
          disabled={page >= pages}
          onClick={() => onChange(page + 1)}
        >
          التالي
        </Button>
      </div>
    </div>
  );
}

export function DebtsTab({
  onOpenCustomer,
  onOpenSupplier,
  onOpenRepairs,
}: {
  onOpenCustomer?: (id: number) => void;
  onOpenSupplier?: (id: number) => void;
  onOpenRepairs?: () => void;
}) {
  const { can } = usePermissions();
  const canCollect = can("action.customer.collect");
  const canPay = can("action.supplier.pay");
  const [data, setData] = useState<DebtsResult | null>(null);
  const [customerPage, setCustomerPage] = useState(1);
  const [supplierPage, setSupplierPage] = useState(1);
  const [repairPage, setRepairPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [paying, setPaying] = useState<
    | { kind: "customer"; id: number; name: string; remaining: number }
    | { kind: "supplier"; id: number; name: string; remaining: number }
    | null
  >(null);

  async function load() {
    setLoading(true);
    setError("");
    try {
      setData(
        await api<DebtsResult>(
          `/accounts/debts?page=${customerPage}&page_size=${PAGE_SIZE}`,
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر تحميل الديون");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [customerPage]);

  const repairTotal = useMemo(
    () => data?.repairs.reduce((sum, row) => sum + row.remaining, 0) ?? 0,
    [data],
  );
  const customerTotal = (data?.totals.receivables ?? 0) - repairTotal;
  const oldestCustomer = oldestDate(
    data?.customers.items.map((row) => row.oldest_doc_date) ?? [],
  );
  const oldestSupplier = oldestDate(
    data?.suppliers.map((row) => row.oldest_invoice_date) ?? [],
  );
  const customerOldestDays = daysSince(oldestCustomer);
  const supplierOldestDays = daysSince(oldestSupplier);

  const supplierPages = Math.max(1, Math.ceil((data?.suppliers.length ?? 0) / PAGE_SIZE));
  const repairPages = Math.max(1, Math.ceil((data?.repairs.length ?? 0) / PAGE_SIZE));
  const supplierSlice =
    data?.suppliers.slice((supplierPage - 1) * PAGE_SIZE, supplierPage * PAGE_SIZE) ?? [];
  const repairSlice =
    data?.repairs.slice((repairPage - 1) * PAGE_SIZE, repairPage * PAGE_SIZE) ?? [];
  const customerPages = Math.max(
    1,
    Math.ceil((data?.customers.total ?? 0) / PAGE_SIZE),
  );

  if (loading && !data) return <Card className="py-8 text-center">جارٍ التحميل...</Card>;
  if (error) return <Card className="py-8 text-center text-red-600">{error}</Card>;
  if (!data) return null;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card className="border-emerald-200 bg-emerald-50">
          <div className="text-sm font-semibold text-emerald-800">لينا عند الناس</div>
          <div className="mt-2 text-3xl font-bold text-emerald-700">
            <Money value={data.totals.receivables} tone="inherit" />
          </div>
          <div className="mt-1 text-xs text-emerald-700">
            عملاء {egp(customerTotal)} + صيانة {egp(repairTotal)}
          </div>
          <div className="mt-1 text-xs text-emerald-700">
            عدد العملاء {data.customers.total}
            {customerOldestDays === null ? "" : ` · أقدم دين من ${daysText(customerOldestDays)}`}
          </div>
        </Card>
        {data.suppliers_visible && (
          <Card className="border-red-200 bg-red-50">
            <div className="text-sm font-semibold text-red-800">علينا للموردين</div>
            <div className="mt-2 text-3xl font-bold text-red-700">
              <Money value={data.totals.payables} tone="inherit" />
            </div>
            <div className="mt-1 text-xs text-red-700">
              عدد الموردين {data.suppliers.length}
              {supplierOldestDays === null ? "" : ` · أقدم دين من ${daysText(supplierOldestDays)}`}
            </div>
          </Card>
        )}
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <Card>
            <h2 className="text-lg font-bold text-slate-900">ديون العملاء</h2>
            {data.customers.items.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">لا يوجد</p>
            ) : (
              <>
                <div className="mt-3 space-y-2">
                  {data.customers.items.map((row) => {
                    const days = daysSince(row.oldest_doc_date);
                    return (
                      <div
                        key={row.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <PartyButton
                              name={row.name}
                              phone={row.phone}
                              onClick={() => onOpenCustomer?.(row.id)}
                            />
                            {days !== null && days > 30 && (
                              <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold text-red-700">
                                متأخر
                              </span>
                            )}
                          </div>
                          <AgeLine date={row.oldest_doc_date} />
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          <Money
                            value={row.remaining}
                            tone="success"
                            className="text-2xl font-bold"
                          />
                          {canCollect && (
                            <Button
                              className="h-9"
                              onClick={() =>
                                setPaying({
                                  kind: "customer",
                                  id: row.id,
                                  name: row.name,
                                  remaining: row.remaining,
                                })
                              }
                            >
                              استلم دفعة
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <Pager
                  page={customerPage}
                  pages={customerPages}
                  onChange={setCustomerPage}
                />
              </>
            )}
          </Card>

          <Card>
            <h2 className="text-lg font-bold text-slate-900">باقي تذاكر الصيانة</h2>
            {repairSlice.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">لا يوجد</p>
            ) : (
              <>
                <div className="mt-3 space-y-2">
                  {repairSlice.map((row) => (
                    <div
                      key={row.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3"
                    >
                      <div className="min-w-0">
                        <PartyButton
                          name={`تذكرة #${row.number} — ${row.customer_name}`}
                          phone={row.customer_phone}
                          onClick={() => onOpenRepairs?.()}
                        />
                        {row.status && (
                          <div className="text-xs text-slate-500">
                            {REPAIR_STATUS_LABEL[row.status] ?? row.status}
                            {row.price_basis === "estimate" ? " · على التقدير" : ""}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        <Money
                          value={row.remaining}
                          tone="success"
                          className="text-2xl font-bold"
                        />
                        <Button
                          className="h-9"
                          onClick={() => onOpenRepairs?.()}
                        >
                          استلم دفعة
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
                <Pager page={repairPage} pages={repairPages} onChange={setRepairPage} />
              </>
            )}
          </Card>
        </div>

        {data.suppliers_visible && (
          <Card>
            <h2 className="text-lg font-bold text-slate-900">ديون الموردين</h2>
            {supplierSlice.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">لا يوجد</p>
            ) : (
              <>
                <div className="mt-3 space-y-2">
                  {supplierSlice.map((row) => {
                    const days = daysSince(row.oldest_invoice_date);
                    return (
                      <div
                        key={row.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <PartyButton
                              name={row.name}
                              phone={row.phone}
                              onClick={() => onOpenSupplier?.(row.id)}
                            />
                            {days !== null && days > 30 && (
                              <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold text-red-700">
                                متأخر
                              </span>
                            )}
                          </div>
                          <AgeLine date={row.oldest_invoice_date} />
                          {row.next_due_date && (
                            <div className="text-xs font-semibold text-amber-700">
                              مستحق يوم {arabicDateShort(row.next_due_date)}
                            </div>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          <Money
                            value={row.remaining}
                            tone="payable"
                            className="text-2xl font-bold"
                          />
                          {canPay && (
                            <Button
                              className="h-9"
                              onClick={() =>
                                setPaying({
                                  kind: "supplier",
                                  id: row.id,
                                  name: row.name,
                                  remaining: row.remaining,
                                })
                              }
                            >
                              سدّد دفعة
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <Pager
                  page={supplierPage}
                  pages={supplierPages}
                  onChange={setSupplierPage}
                />
              </>
            )}
          </Card>
        )}
      </div>

      {paying && (
        <PartyPaymentDialog
          kind={paying.kind}
          partyId={paying.id}
          partyName={paying.name}
          remaining={paying.remaining}
          onClose={() => setPaying(null)}
          onDone={() => void load()}
        />
      )}
    </div>
  );
}
