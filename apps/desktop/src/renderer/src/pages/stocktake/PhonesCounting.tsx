import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiRequestError } from "../../lib/api";
import { useToast } from "../../components/Toast";
import { Card, Field, Input, Table } from "../../components/ui";
import { CONDITION_LABEL, PHONE_STATUS_LABEL } from "./stocktakeLabels";
import { ErrorAlert, FilterChips, Pill, SkeletonRows } from "./StocktakeParts";
import type { CountItem, Paged, ScanResponse, ScanResult } from "./stocktakeTypes";

type StateFilter = "all" | "uncounted" | "counted";
const FILTERS = [
  ["all", "الكل"],
  ["uncounted", "لم تُمسح"],
  ["counted", "تم مسحها"],
] as const;

const RESULT_TEXT: Record<ScanResult, { text: string; box: string }> = {
  found: { text: "تم العدّ", box: "border-emerald-200 bg-emerald-50 text-emerald-800" },
  already_counted: { text: "تم مسحه من قبل", box: "border-slate-200 bg-slate-50 text-slate-700" },
  not_in_count: {
    text: "الجهاز مش ضمن مخزون الجرد (ممكن يكون مباع أو تالف). اتسجل للتحقيق",
    box: "border-amber-200 bg-amber-50 text-amber-800",
  },
  unknown: {
    text: "الـ IMEI ده مش مسجّل في النظام. اتسجل للتحقيق",
    box: "border-red-200 bg-red-50 text-red-800",
  },
};

interface Recent {
  key: number;
  imei: string;
  result: ScanResult;
  label: string;
}

export function PhonesCounting({
  countId,
  readOnly,
  onProgress,
}: {
  countId: number;
  readOnly: boolean;
  onProgress: () => void;
}) {
  const toast = useToast();
  const [imei, setImei] = useState("");
  const [state, setState] = useState<StateFilter>("all");
  const [data, setData] = useState<Paged<CountItem> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [last, setLast] = useState<{ result: ScanResult; label: string } | null>(null);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const counter = useRef(0);

  const load = useCallback(
    async (filter: StateFilter) => {
      try {
        const params = new URLSearchParams({ kind: "phones", state: filter, page: "1", page_size: "200" });
        setData(await api<Paged<CountItem>>(`/stocktake/${countId}/items?${params.toString()}`));
        setError(null);
      } catch (e) {
        setError(e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل الهواتف");
      }
    },
    [countId],
  );

  useEffect(() => {
    void load(state);
  }, [load, state]);

  async function scan() {
    const value = imei.trim();
    if (!value || busy) return;
    setBusy(true);
    setScanError(null);
    try {
      const response = await api<ScanResponse>(`/stocktake/${countId}/phones/scan`, {
        method: "POST",
        body: { imei: value },
      });
      const label = response.phone ? `${response.phone.brand} ${response.phone.model}` : "غير معروف";
      setLast({ result: response.result, label });
      counter.current += 1;
      setRecent((current) =>
        [{ key: counter.current, imei: response.imei, result: response.result, label }, ...current].slice(0, 8),
      );
      if (response.result === "not_in_count" || response.result === "unknown") {
        toast.toast({ kind: "warning", title: "يحتاج تحقيق", message: RESULT_TEXT[response.result].text });
      }
      setImei("");
      onProgress();
      await load(state);
    } catch (e) {
      setScanError(e instanceof ApiRequestError ? e.messageAr : "تعذر تسجيل المسح");
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3.5">
        <div className="min-w-[240px] flex-[2]">
          <Field label="امسح الـ IMEI (أو اكتبه) ثم Enter" {...(scanError ? { error: scanError } : {})}>
            <Input
              ref={inputRef}
              value={imei}
              autoFocus
              disabled={readOnly || busy}
              inputMode="numeric"
              dir="ltr"
              placeholder="15 رقم"
              onChange={(event) => setImei(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                void scan();
              }}
            />
          </Field>
        </div>
        <FilterChips options={FILTERS} value={state} onChange={setState} />
      </div>

      {last && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-sm font-semibold ${RESULT_TEXT[last.result].box}`}
        >
          {last.label} — {RESULT_TEXT[last.result].text}
          {recent.length > 1 && (
            <ul className="mt-2 space-y-0.5 text-xs font-normal opacity-80">
              {recent.slice(1).map((row) => (
                <li key={row.key} className="flex gap-2">
                  <bdi dir="ltr" className="tabular-nums">
                    {row.imei}
                  </bdi>
                  <span>{row.label}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {error && <ErrorAlert message={error} />}

      <Card>
        {!data ? (
          <SkeletonRows testId="stocktake-phones-skeleton" />
        ) : data.items.length === 0 ? (
          <div className="py-8 text-center text-slate-500">لا توجد هواتف مطابقة</div>
        ) : (
          <Table>
            <thead>
              <tr>
                <th className="p-3">الهاتف</th>
                <th className="p-3">النوع</th>
                <th className="p-3">حالة المخزون</th>
                <th className="p-3">العدّ</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id} className="border-t hover:bg-slate-50">
                  <td className="p-3 font-semibold">
                    <span className="font-semibold text-brand">
                      {item.phone_brand} {item.phone_model}
                    </span>
                    <span className="block text-xs font-normal text-slate-400">
                      <bdi dir="ltr">{item.phone_imei}</bdi>
                    </span>
                  </td>
                  <td className="p-3">{CONDITION_LABEL[item.phone_condition ?? ""] ?? "—"}</td>
                  <td className="p-3">{PHONE_STATUS_LABEL[item.phone_status ?? ""] ?? item.phone_status}</td>
                  <td className="p-3">
                    {item.counted_qty === 1 ? <Pill tone="green">تم المسح</Pill> : <Pill tone="slate">لم يُمسح</Pill>}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
