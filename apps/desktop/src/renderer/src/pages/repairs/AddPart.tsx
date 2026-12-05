import { useEffect, useRef, useState } from "react";
import { egpToPiasters } from "@cashier/shared";
import { api } from "../../lib/api";
import { Button, Input, Money } from "../../components/ui";
import { ErrorSummary } from "../../components/forms/ErrorSummary";
import { FormField } from "../../components/forms/FormField";
import { useToast } from "../../components/Toast";
import {
  useFormValidation,
  type FieldSpec,
  type FormError,
} from "../../components/forms/useFormValidation";
import {
  applyServerErrors,
  toLatinDigits,
  type Detail,
  type Paged,
  type ProductRow,
} from "./shared";

const ADD_SPECS: FieldSpec[] = [
  { id: "product_id", label: "ابحث عن القطعة بالاسم أو الكود", path: "product_id" },
  { id: "description", label: "وصف القطعة", path: "description" },
  { id: "qty", label: "الكمية", path: "qty" },
  { id: "unit_price", label: "السعر للعميل (ج)", path: "unit_price" },
  { id: "unit_cost", label: "التكلفة (ج) — للمالك فقط", path: "unit_cost" },
];

/** Adds one part from stock, from the customer, or bought outside. */
export function AddPart({
  ticketId,
  fullView,
  onAdded,
}: {
  ticketId: number;
  fullView: boolean;
  onAdded: (next: Detail) => void;
}) {
  const toast = useToast();
  const form = useFormValidation();
  const savingRef = useRef(false);
  const [mode, setMode] = useState<"stock" | "customer" | "external">("stock");
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<ProductRow[]>([]);
  const [picked, setPicked] = useState<ProductRow | null>(null);
  const [qty, setQty] = useState("1");
  const [description, setDescription] = useState("");
  const [priceText, setPriceText] = useState("");
  const [costText, setCostText] = useState("");
  const [nonReturnable, setNonReturnable] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (mode !== "stock" || !search.trim() || picked) {
      setResults([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const q = new URLSearchParams({ page: "1", page_size: "8", search: search.trim() });
      api<Paged<ProductRow>>(`/products?${q}`)
        .then((r) => {
          if (!cancelled) setResults(r.items);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mode, search, picked]);

  function submit() {
    if (savingRef.current || busy) return;
    savingRef.current = true;
    const local: FormError[] = [];
    const n = Number(qty);
    if (!Number.isInteger(n) || n < 1) {
      local.push({ fieldId: "qty", label: "الكمية", message: "الكمية غير صحيحة" });
    }
    const body: Record<string, unknown> = { qty: n, source: mode };
    if (mode === "stock") {
      if (!picked) {
        local.push({ fieldId: "product_id", label: "ابحث عن القطعة بالاسم أو الكود", message: "اختر القطعة من المخزون" });
      } else {
        body.product_id = picked.id;
        if (nonReturnable) body.non_returnable = true;
      }
    } else {
      const descriptionLabel = mode === "customer" ? "اسم القطعة" : "وصف القطعة";
      if (!description.trim()) {
        local.push({
          fieldId: "description",
          label: descriptionLabel,
          message: mode === "customer" ? "اكتب اسم القطعة المصاحبة للجهاز" : "اكتب وصف القطعة",
        });
      } else {
        body.description = description.trim();
      }
      if (mode === "external") {
        const price = priceText.trim() ? egpToPiasters(priceText) : 0;
        if (price === null) {
          local.push({ fieldId: "unit_price", label: "السعر للعميل (ج)", message: "سعر القطعة غير صحيح" });
        } else {
          body.unit_price = price;
        }
        if (fullView && costText.trim()) {
          const cost = egpToPiasters(costText);
          if (cost === null) {
            local.push({ fieldId: "unit_cost", label: "التكلفة (ج) — للمالك فقط", message: "تكلفة القطعة غير صحيحة" });
          } else {
            body.unit_cost = cost;
          }
        }
      }
    }
    const errs = form.validate(ADD_SPECS, null, {}, local);
    if (errs.length) {
      form.focusFirst();
      savingRef.current = false;
      return;
    }
    void save(body);
  }

  async function save(body: Record<string, unknown>) {
    setBusy(true);
    try {
      const next = await api<Detail>(`/repairs/${ticketId}/parts`, { method: "POST", body });
      onAdded(next);
      setPicked(null);
      setSearch("");
      setQty("1");
      setDescription("");
      setPriceText("");
      setCostText("");
      setNonReturnable(false);
      toast.toast({
        kind: "success",
        title: "تمت إضافة القطعة",
        message:
          mode === "stock"
            ? "اتخصمت من المخزون"
            : mode === "customer"
              ? "قطعة مع الجهاز — بدون تكلفة"
              : "قطعة خارجية",
      });
    } catch (e) {
      applyServerErrors(form, ADD_SPECS, e);
    } finally {
      setBusy(false);
      savingRef.current = false;
    }
  }

  return (
    <div className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap gap-2">
        {([
          ["stock", "من المخزون"],
          ["customer", "مع الجهاز (من العميل)"],
          ["external", "من الخارج"],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setMode(key)}
            className={`rounded-full border px-4 py-1.5 text-sm font-semibold ${
              mode === key ? "border-brand bg-brand text-white" : "border-line bg-white text-slate-600"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
        <ErrorSummary form={form} />
        {mode === "stock" ? (
          <div className="md:col-span-2">
            <FormField id="product_id" label="ابحث عن القطعة بالاسم أو الكود" form={form}>
              <Input
                value={picked ? picked.name : search}
                onChange={(e) => {
                  setPicked(null);
                  setSearch(e.target.value);
                }}
              />
            </FormField>
            {results.length > 0 && (
              <div className="mt-1 max-h-48 overflow-y-auto rounded-xl border border-slate-200 bg-white">
                {results.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className="flex w-full items-center justify-between px-3 py-2 text-start text-sm hover:bg-slate-50"
                    onClick={() => {
                      setPicked(r);
                      setResults([]);
                    }}
                  >
                    <span>{r.name}</span>
                    <span className="text-slate-500">
                      {<Money value={r.sale_price} />}
                      {r.qty !== undefined ? ` — المتاح ${r.qty}` : ""}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
            <FormField id="description" label={mode === "customer" ? "اسم القطعة" : "وصف القطعة"} form={form}>
              <Input maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} />
            </FormField>
            {mode === "external" && (
              <>
                <FormField id="unit_price" label="السعر للعميل (ج)" form={form}>
                  <Input inputMode="decimal" value={priceText} onChange={(e) => setPriceText(toLatinDigits(e.target.value))} />
                </FormField>
                {fullView && (
                  <FormField id="unit_cost" label="التكلفة (ج) — للمالك فقط" form={form}>
                    <Input inputMode="decimal" value={costText} onChange={(e) => setCostText(toLatinDigits(e.target.value))} />
                  </FormField>
                )}
              </>
            )}
          </>
        )}
        <FormField id="qty" label="الكمية" form={form}>
          <Input value={qty} onChange={(e) => setQty(e.target.value)} />
        </FormField>
      </div>
      {mode === "stock" && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-5" checked={nonReturnable} onChange={(e) => setNonReturnable(e.target.checked)} />
          غير قابلة للإرجاع للمخزون (القطعة اتفتحت أو اتطلبت مخصوص)
        </label>
      )}
      {picked && (
        <div className="text-sm text-slate-600">
          سعر القطعة للعميل: <strong>{<Money value={picked.sale_price} />}</strong> للوحدة
        </div>
      )}
      <Button disabled={busy} onClick={submit}>
        {busy ? "جاري الإضافة…" : "إضافة القطعة"}
      </Button>
    </div>
  );
}
