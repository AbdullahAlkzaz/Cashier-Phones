import {
  Banknote,
  Loader2,
  PackageCheck,
  Play,
  Search,
  Smartphone,
  Truck,
  Wallet,
  Wrench,
} from "lucide-react";
import { Button, Card, Field, Input, Money, StatCard, Table } from "../../components/ui";
import { Tabs, type TabItem } from "../../components/Tabs";
import { StatusBadge } from "./components";
import { PhoneNumber } from "../../components/PhoneNumber";
import {
  REPAIR_TABS,
  receivedAgoLabel,
  remainingOnCustomer,
  type Paged,
  type Panel,
  type RepairStats,
  type Row,
} from "./shared";

/**
 * The ticket list, laid out like the inventory screen: tabs under the header, a labelled
 * search row, then one table inside a card. Each row keeps its current action:
 * «تسليم» for a cashier on a ready device, «بدء الصيانة» for a technician on a received
 * one, and «فتح» always.
 */
export function RepairList({
  tabs = REPAIR_TABS,
  status,
  onStatus,
  search,
  onSearch,
  data,
  loading,
  error,
  page,
  pages,
  onPage,
  canSeeMoney,
  canDeliver,
  canStart,
  stats = null,
  readyCount = null,
  busyId = null,
  onOpen,
  onStart,
}: {
  tabs?: TabItem[];
  status: string;
  onStatus: (key: string) => void;
  search: string;
  onSearch: (value: string) => void;
  data: Paged<Row> | null;
  loading: boolean;
  error: string;
  page: number;
  pages: number;
  onPage: (page: number) => void;
  canSeeMoney: boolean;
  canDeliver: boolean;
  canStart: boolean;
  /** Server totals for the current tab/search; null while loading or when not allowed. */
  stats?: RepairStats | null;
  /** Ready-for-delivery count, independent of the tab; null when the user cannot deliver. */
  readyCount?: number | null;
  busyId?: number | null;
  onOpen: (row: Row, panel?: Exclude<Panel, null>) => void;
  onStart: (row: Row) => void;
}) {
  const activeTab = tabs.find((tab) => tab.key === status);
  const activeLabel = activeTab?.label.replace(/\s*\(\d+\)$/, "");
  return (
    <div className="space-y-4">
      <Tabs tabs={tabs} active={status} onChange={onStatus} />

      <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
        <StatCard compact label="عدد التذاكر" value={data?.total ?? 0} note={activeLabel} icon={Wrench} />
        {canSeeMoney && (
          <StatCard compact
            label="المتبقي على العملاء"
            value={stats ? <Money compact value={stats.due} tone="out" /> : "—"}
            note="تذاكر لها سعر ولم تُسدَّد بالكامل"
            icon={Banknote}
          />
        )}
        {canSeeMoney && (
          <StatCard compact
            label="العربون المحتجز"
            value={stats ? <Money compact value={stats.held} tone="in" /> : "—"}
            note="على التذاكر المفتوحة"
            icon={Wallet}
          />
        )}
        {readyCount !== null && (
          <StatCard compact label="جاهزة للتسليم" value={readyCount} icon={PackageCheck} />
        )}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[260px] flex-1">
          <Field label="بحث بالتذكرة أو الاسم أو التليفون أو الموديل">
            <div className="relative">
              <Search
                className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <Input
                aria-label="بحث في تذاكر الصيانة"
                placeholder="رقم التذكرة، الاسم، التليفون، الموديل"
                className="pr-10"
                value={search}
                onChange={(event) => onSearch(event.target.value)}
              />
            </div>
          </Field>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      {loading && !data ? (
        <Card className="flex items-center justify-center gap-2 py-10 text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
          جاري تحميل التذاكر…
        </Card>
      ) : !data?.items.length ? (
        <Card className="py-12 text-center">
          <Wrench className="mx-auto mb-3 h-10 w-10 text-slate-300" aria-hidden="true" />
          <p className="text-slate-600">لا توجد تذاكر صيانة</p>
          {search && <p className="mt-1 text-sm text-slate-400">جرّب بحثًا آخر أو امسح خانة البحث.</p>}
        </Card>
      ) : (
        <>
          <Card aria-busy={loading}>
            <Table>
              <thead>
                <tr>
                  <th className="p-3">التذكرة</th>
                  <th className="p-3">الجهاز والعطل</th>
                  <th className="p-3">الحالة</th>
                  <th className="p-3">الاستلام</th>
                  {canSeeMoney && <th className="p-3">العربون</th>}
                  {canSeeMoney && <th className="p-3">المتبقي</th>}
                  <th className="p-3">الإجراء</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((ticket) => {
                  const remaining = remainingOnCustomer(ticket);
                  const quick =
                    ticket.status === "ready" && canDeliver
                      ? { label: "تسليم", icon: Truck, run: () => onOpen(ticket, "deliver") }
                      : ticket.status === "received" && canStart
                        ? { label: "بدء الصيانة", icon: Play, run: () => onStart(ticket) }
                        : null;
                  return (
                    <tr key={ticket.id} className="border-t">
                      <td className="p-3">
                        <div className="flex items-center gap-3">
                          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white">
                            <Smartphone className="h-5 w-5 text-slate-400" aria-hidden="true" />
                          </div>
                          <div className="min-w-0">
                            <button
                              type="button"
                              className="block max-w-[220px] truncate text-start font-bold text-brand hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                              onClick={() => onOpen(ticket)}
                            >
                              {ticket.customer_name}
                            </button>
                            <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                              <bdi dir="ltr">#{ticket.number}</bdi>
                              <span aria-hidden="true">·</span>
                              <PhoneNumber value={ticket.customer_phone} className="text-xs" showCall={false} />
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="font-semibold text-slate-800">{ticket.device_model}</div>
                        <div className="mt-0.5 max-w-[260px] truncate text-xs text-slate-500">
                          {ticket.fault}
                        </div>
                      </td>
                      <td className="p-3">
                        <StatusBadge status={ticket.status} />
                      </td>
                      <td className="p-3">
                        <bdi dir="ltr" className="text-slate-700">
                          {ticket.received_at.slice(0, 10)}
                        </bdi>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {receivedAgoLabel(ticket.received_at)}
                        </div>
                      </td>
                      {canSeeMoney && (
                        <td className="p-3 font-semibold text-emerald-700">
                          {ticket.deposits_paid > 0 ? (
                            <Money value={ticket.deposits_paid} tone="inherit" />
                          ) : (
                            <span className="font-normal text-slate-400">—</span>
                          )}
                        </td>
                      )}
                      {canSeeMoney && (
                        <td className="p-3 font-semibold text-red-700">
                          {remaining !== null && ticket.status !== "cancelled" ? (
                            <Money value={remaining} tone="inherit" />
                          ) : (
                            <span className="font-normal text-slate-400">—</span>
                          )}
                        </td>
                      )}
                      <td className="p-3">
                        <div className="flex items-center gap-2">
                          {quick && (
                            <Button
                              variant={ticket.status === "ready" ? "success" : "primary"}
                              className="h-9 px-3 text-sm"
                              disabled={busyId === ticket.id}
                              onClick={quick.run}
                            >
                              <quick.icon className="ml-2 h-4 w-4" aria-hidden="true" />
                              {busyId === ticket.id ? "جاري التنفيذ…" : quick.label}
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            className="h-9 px-3 text-sm"
                            onClick={() => onOpen(ticket)}
                          >
                            فتح
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </Card>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm">
            <span className="text-slate-600">
              إجمالي النتائج: <strong>{data.total}</strong>
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                className="h-9 px-3"
                disabled={page <= 1}
                onClick={() => onPage(page - 1)}
              >
                السابق
              </Button>
              <span className="py-2 text-slate-500">
                صفحة {page} من {pages}
              </span>
              <Button
                variant="ghost"
                className="h-9 px-3"
                disabled={page >= pages}
                onClick={() => onPage(page + 1)}
              >
                التالي
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
