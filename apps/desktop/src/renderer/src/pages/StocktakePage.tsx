import { useCallback, useEffect, useState } from "react";
import { ClipboardList, Plus } from "lucide-react";
import { api, ApiRequestError } from "../lib/api";
import { PageHeader } from "../components/PageHeader";
import {
  ActionMenu,
  Button,
  Card,
  Field,
  formatCount,
  Input,
  Modal,
  Select,
  StatCard,
  Table,
  arabicDateTime,
} from "../components/ui";
import { usePermissions } from "../lib/usePermissions";
import { PHASE_LABEL, PHASE_TONE, SCOPE_LABEL } from "./stocktake/stocktakeLabels";
import { SessionView } from "./stocktake/SessionView";
import { ErrorAlert, Pagination, Pill, SkeletonRows } from "./stocktake/StocktakeParts";
import type { CountDetail, CountHeader, Paged, Scope } from "./stocktake/stocktakeTypes";

export function StocktakePage() {
  const { can } = usePermissions();
  const canView = can("page.stocktake");
  const canCount = can("action.stocktake.count");
  const [list, setList] = useState<Paged<CountHeader> | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [scope, setScope] = useState<Scope>("all");
  const [notes, setNotes] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setList(await api<Paged<CountHeader>>(`/stocktake?page=${page}&page_size=20`));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل جلسات الجرد");
    }
  }, [page]);

  useEffect(() => {
    if (canView) void load();
  }, [canView, load]);

  if (!canView) {
    return (
      <Card>
        <p className="text-slate-700">ليس لديك صلاحية فتح صفحة الجرد.</p>
      </Card>
    );
  }

  if (selected !== null) {
    return <SessionView id={selected} onBack={() => setSelected(null)} onChanged={() => void load()} />;
  }

  const openSession = list?.items.find((row) => row.phase === "counting" || row.phase === "review");
  const lastApproved = list?.items.find((row) => row.phase === "completed");
  const pages = list ? Math.max(1, Math.ceil(list.total / list.page_size)) : 1;

  async function create() {
    setCreating(true);
    setCreateError(null);
    try {
      const created = await api<CountDetail>("/stocktake", {
        method: "POST",
        body: { scope, notes: notes.trim() || undefined },
      });
      setNewOpen(false);
      setNotes("");
      setScope("all");
      await load();
      setSelected(created.id);
    } catch (e) {
      setCreateError(e instanceof ApiRequestError ? e.messageAr : "تعذر فتح الجلسة");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        icon={ClipboardList}
        title="الجرد"
        subtitle="عدّ المنتجات ومسح الهواتف ومراجعة الفروقات قبل اعتمادها"
        action={
          canCount &&
          (openSession ? (
            <Button onClick={() => setSelected(openSession.id)}>متابعة الجلسة المفتوحة</Button>
          ) : (
            <Button onClick={() => setNewOpen(true)}>
              <Plus className="ml-2 h-4 w-4" aria-hidden="true" />
              جلسة جرد جديدة
            </Button>
          ))
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <StatCard label="إجمالي الجلسات" value={formatCount(list?.total ?? 0)} icon={ClipboardList} />
        <StatCard label="جلسة مفتوحة" value={formatCount(openSession ? 1 : 0)} />
        <StatCard label="آخر جرد معتمد" value={lastApproved ? arabicDateTime(lastApproved.completed_at) : "—"} />
      </div>

      {error && <ErrorAlert message={error} />}

      <Card>
        {!list ? (
          <SkeletonRows testId="stocktake-list-skeleton" />
        ) : list.items.length === 0 ? (
          <div className="py-8 text-center text-slate-500">لا توجد جلسات جرد بعد</div>
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <th className="p-3">رقم</th>
                  <th className="p-3">التاريخ</th>
                  <th className="p-3">النطاق</th>
                  <th className="p-3">الحالة</th>
                  <th className="p-3">ملاحظات</th>
                  <th className="p-3">الإجراء</th>
                </tr>
              </thead>
              <tbody>
                {list.items.map((row) => (
                  <tr
                    key={row.id}
                    className="cursor-pointer border-t hover:bg-slate-50"
                    onClick={() => setSelected(row.id)}
                  >
                    <td className="p-3 font-semibold">
                      <span className="font-semibold text-brand tabular-nums">{formatCount(row.id)}</span>
                    </td>
                    <td className="p-3">{arabicDateTime(row.created_at)}</td>
                    <td className="p-3">{SCOPE_LABEL[row.scope]}</td>
                    <td className="p-3">
                      <Pill tone={PHASE_TONE[row.phase]}>{PHASE_LABEL[row.phase]}</Pill>
                    </td>
                    <td className="p-3 text-slate-600">{row.notes ?? "—"}</td>
                    <td className="p-3" onClick={(event) => event.stopPropagation()}>
                      <div className="flex justify-end">
                        <ActionMenu
                          label={`خيارات جلسة الجرد ${row.id}`}
                          items={[{ label: "فتح الجلسة", onSelect: () => setSelected(row.id) }]}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pages={pages} total={list.total} onPage={setPage} />
          </>
        )}
      </Card>

      <Modal
        open={newOpen}
        mode="form"
        size="md"
        title="جلسة جرد جديدة"
        dirty={notes.trim() !== ""}
        onClose={() => setNewOpen(false)}
        footer={
          <>
            <Button variant="ghost" disabled={creating} onClick={() => setNewOpen(false)}>
              إلغاء
            </Button>
            <Button disabled={creating} onClick={() => void create()}>
              بدء الجرد
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="نطاق الجرد">
            <Select value={scope} onChange={(event) => setScope(event.target.value as Scope)}>
              <option value="all">{SCOPE_LABEL.all}</option>
              <option value="products">{SCOPE_LABEL.products}</option>
              <option value="phones">{SCOPE_LABEL.phones}</option>
            </Select>
          </Field>
          <Field label="ملاحظات (اختياري)">
            <Input value={notes} maxLength={500} onChange={(event) => setNotes(event.target.value)} />
          </Field>
          <p className="text-sm text-slate-500">
            بيتسجّل رصيد كل صنف وقت الفتح. لن يتغيّر أي رصيد قبل مراجعة الفروقات واعتماد المالك.
          </p>
          {createError && (
            <p role="alert" className="text-sm text-red-600">
              {createError}
            </p>
          )}
        </div>
      </Modal>
    </div>
  );
}
