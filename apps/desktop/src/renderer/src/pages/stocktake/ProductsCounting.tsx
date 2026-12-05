import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiRequestError } from "../../lib/api";
import { useToast } from "../../components/Toast";
import { Card, Field, formatCount, Input, Table } from "../../components/ui";
import { ErrorAlert, FilterChips, Pagination, Pill, SkeletonRows } from "./StocktakeParts";
import type { CountItem, CountProductResponse, Paged } from "./stocktakeTypes";

type StateFilter = "all" | "uncounted" | "counted" | "differences";
const PAGE_SIZE = 50;
const FILTERS = [
  ["all", "الكل"],
  ["uncounted", "لم تُعدّ"],
  ["counted", "تم عدّها"],
  ["differences", "فيها فروقات"],
] as const;

function DiffPill({ system, counted }: { system: number; counted: number | null }) {
  if (counted === null) return <Pill tone="slate">لم يُعدّ</Pill>;
  const diff = counted - system;
  if (diff === 0) return <Pill tone="green">مطابق</Pill>;
  return (
    <Pill tone={diff > 0 ? "amber" : "red"}>
      <bdi dir="ltr">{diff > 0 ? `+${diff}` : String(diff)}</bdi>
    </Pill>
  );
}

export function ProductsCounting({
  countId,
  readOnly,
  onProgress,
}: {
  countId: number;
  readOnly: boolean;
  onProgress: () => void;
}) {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [state, setState] = useState<StateFilter>("all");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<CountItem> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState<Set<number>>(new Set());
  const searchRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<Array<HTMLInputElement | null>>([]);
  const focusFirst = useRef(false);
  const requestNo = useRef(0);
  // State closures are stale when focus() triggers onBlur right after Enter, so keep synchronous mirrors.
  const draftsRef = useRef<Record<number, string>>({});
  const savedRef = useRef<Map<number, number>>(new Map());
  const inFlight = useRef<Set<number>>(new Set());

  function setDraft(id: number, value: string) {
    draftsRef.current = { ...draftsRef.current, [id]: value };
    setDrafts(draftsRef.current);
  }
  function clearDraft(id: number) {
    const { [id]: _drop, ...rest } = draftsRef.current;
    draftsRef.current = rest;
    setDrafts(rest);
  }

  const load = useCallback(
    async (query: string, filter: StateFilter, pageNo: number) => {
      const mine = ++requestNo.current;
      const params = new URLSearchParams({
        kind: "products",
        state: filter,
        page: String(pageNo),
        page_size: String(PAGE_SIZE),
      });
      if (query.trim()) params.set("q", query.trim());
      try {
        const result = await api<Paged<CountItem>>(`/stocktake/${countId}/items?${params.toString()}`);
        if (mine !== requestNo.current) return;
        setData(result);
        setError(null);
      } catch (e) {
        if (mine !== requestNo.current) return;
        setError(e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل الأصناف");
      }
    },
    [countId],
  );

  useEffect(() => {
    const timer = setTimeout(() => void load(q, state, page), 250);
    return () => clearTimeout(timer);
  }, [q, state, page, load]);

  useEffect(() => {
    if (focusFirst.current && data && data.items.length > 0) {
      focusFirst.current = false;
      rowRefs.current[0]?.focus();
      rowRefs.current[0]?.select();
    }
  }, [data]);

  async function save(item: CountItem) {
    const raw = draftsRef.current[item.id];
    if (raw === undefined || inFlight.current.has(item.id)) return;
    const trimmed = raw.trim();
    if (trimmed === "") {
      clearDraft(item.id);
      return;
    }
    const qty = Number(trimmed);
    if (!Number.isInteger(qty) || qty < 0) {
      toast.toast({ kind: "error", title: "كمية غير صحيحة", message: "اكتب عددًا صحيحًا من صفر فأكثر" });
      return;
    }
    if (qty === (savedRef.current.get(item.id) ?? item.counted_qty)) {
      clearDraft(item.id);
      return;
    }
    if (item.product_id === null) return;
    inFlight.current.add(item.id);
    setSaving((current) => new Set(current).add(item.id));
    try {
      const result = await api<CountProductResponse>(`/stocktake/${countId}/products/count`, {
        method: "POST",
        body: { product_id: item.product_id, counted_qty: qty },
      });
      savedRef.current.set(item.id, result.counted_qty);
      setData((current) =>
        current
          ? {
              ...current,
              items: current.items.map((row) =>
                row.id === item.id
                  ? { ...row, counted_qty: result.counted_qty, difference: result.difference }
                  : row,
              ),
            }
          : current,
      );
      clearDraft(item.id);
      onProgress();
    } catch (e) {
      toast.toast({
        kind: "error",
        title: "لم يُحفظ العدّ",
        message: e instanceof ApiRequestError ? e.messageAr : "حدث خطأ",
        persistent: true,
      });
    } finally {
      inFlight.current.delete(item.id);
      setSaving((current) => {
        const next = new Set(current);
        next.delete(item.id);
        return next;
      });
    }
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3.5">
        <div className="min-w-[240px] flex-[2]">
          <Field label="بحث بالاسم أو SKU أو الباركود">
            <Input
              ref={searchRef}
              value={q}
              autoFocus
              disabled={readOnly}
              placeholder="امسح الباركود أو ابحث بالاسم، ثم Enter"
              onChange={(event) => {
                setQ(event.target.value);
                setPage(1);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                focusFirst.current = true;
                void load(q, state, 1);
              }}
            />
          </Field>
        </div>
        <FilterChips
          options={FILTERS}
          value={state}
          onChange={(value) => {
            setState(value);
            setPage(1);
          }}
        />
      </div>

      {error && <ErrorAlert message={error} />}

      <Card>
        {!data ? (
          <SkeletonRows testId="stocktake-products-skeleton" />
        ) : data.items.length === 0 ? (
          <div className="py-8 text-center text-slate-500">لا توجد أصناف مطابقة</div>
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <th className="p-3">الصنف</th>
                  <th className="p-3">الرصيد وقت الفتح</th>
                  <th className="p-3">الكمية المعدودة</th>
                  <th className="p-3">الحالة</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item, index) => (
                  <tr key={item.id} className="border-t hover:bg-slate-50">
                    <td className="p-3 font-semibold">
                      <span className="font-semibold text-brand">{item.product_name}</span>
                      <span className="block text-xs font-normal text-slate-400">
                        <bdi dir="ltr">{item.product_barcode ?? "—"}</bdi> · <bdi dir="ltr">{item.product_sku ?? "—"}</bdi>
                      </span>
                    </td>
                    <td className="p-3">
                      <bdi dir="ltr" className="tabular-nums font-bold">
                        {formatCount(item.system_qty)}
                      </bdi>
                    </td>
                    <td className="p-3">
                      <Input
                        ref={(element) => {
                          rowRefs.current[index] = element;
                        }}
                        type="number"
                        min={0}
                        inputMode="numeric"
                        disabled={readOnly || saving.has(item.id)}
                        aria-label={`الكمية المعدودة: ${item.product_name ?? ""}`}
                        className="!h-10 !w-28 text-center"
                        value={drafts[item.id] ?? (item.counted_qty === null ? "" : String(item.counted_qty))}
                        onChange={(event) => setDraft(item.id, event.target.value)}
                        onBlur={() => void save(item)}
                        onKeyDown={(event) => {
                          if (event.key !== "Enter") return;
                          event.preventDefault();
                          void save(item).then(() => {
                            setQ("");
                            searchRef.current?.focus();
                          });
                        }}
                      />
                    </td>
                    <td className="p-3">
                      <DiffPill system={item.system_qty} counted={item.counted_qty} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pages={pages} total={data.total} onPage={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}
