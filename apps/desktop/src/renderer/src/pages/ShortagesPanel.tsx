import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Minus, Plus } from "lucide-react";
import { api, apiBlobPost, ApiRequestError } from "../lib/api";
import { usePermissions } from "../lib/usePermissions";
import { useToast } from "../components/Toast";
import { Button, Card, Field, Input, Select, formatCount } from "../components/ui";
import { normalizeSupplierOptions } from "../lib/supplierList";

type Category = { id: number; name: string };
type Supplier = { id: number; name: string };
type ProductOption = { id: number; name: string; barcode?: string | null; sku?: string | null };
type ShortageRow = {
  product_id: number;
  name: string;
  sku: string | null;
  barcode: string | null;
  category_name: string | null;
  current_qty: number;
  min_qty: number;
  status: "out" | "low" | "manual";
  suggested_qty: number;
  last_supplier_id: number | null;
  last_supplier_name: string | null;
  last_unit_cost?: number | null;
  shortage_item_id?: number | null;
  saved_qty_needed?: number | null;
  saved_supplier_id?: number | null;
  saved_supplier_name?: string | null;
  saved_note?: string | null;
  saved_status?: "open" | "ordered" | null;
  is_auto_shortage?: number;
};
type Page<T> = { items: T[]; page: number; page_size: number; total: number; out_count: number; low_count: number };

const PAGE_SIZE = 20;

export function ShortagesPanel() {
  const { can } = usePermissions();
  const { toast } = useToast();
  const canViewCost = can("view.cost");
  const canExport = can("action.shortages.export");
  const canManage = can("action.shortages.manage");

  const [categories, setCategories] = useState<Category[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [suppliersLoading, setSuppliersLoading] = useState(false);
  const [suppliersError, setSuppliersError] = useState<string | null>(null);
  const [rows, setRows] = useState<Page<ShortageRow> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "out" | "low">("all");
  const [page, setPage] = useState(1);

  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [qtyById, setQtyById] = useState<Map<number, number>>(new Map());
  const [supplierById, setSupplierById] = useState<Map<number, number | null>>(new Map());
  const [includeLastCost, setIncludeLastCost] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [selectingAll, setSelectingAll] = useState(false);
  const [allResultsSelected, setAllResultsSelected] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [formProductQuery, setFormProductQuery] = useState("");
  const [formProductResults, setFormProductResults] = useState<ProductOption[]>([]);
  const [formProduct, setFormProduct] = useState<ProductOption | null>(null);
  const [formQty, setFormQty] = useState(1);
  const [formSupplierId, setFormSupplierId] = useState("");
  const [formNote, setFormNote] = useState("");
  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [editingItemId, setEditingItemId] = useState<number | null>(null);
  const [rowBusyId, setRowBusyId] = useState<number | null>(null);

  const loadSuppliers = useCallback(async () => {
    setSuppliersLoading(true);
    setSuppliersError(null);
    try {
      const res = await api<unknown>("/suppliers?status=active");
      setSuppliers(normalizeSupplierOptions(res));
    } catch {
      setSuppliers([]);
      setSuppliersError("تعذر تحميل الموردين");
    } finally {
      setSuppliersLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSuppliers();
    void api<Category[]>("/categories?search=")
      .then((res) => setCategories(Array.isArray(res) ? res : []))
      .catch(() => setCategories([]));
  }, [loadSuppliers]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, supplierId, categoryId, statusFilter]);

  async function load(p = page) {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set("page", String(p));
      params.set("page_size", String(PAGE_SIZE));
      params.set("status", statusFilter);
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (supplierId) params.set("supplier_id", supplierId);
      if (categoryId) params.set("category_id", categoryId);
      const data = await api<Page<ShortageRow>>(`/inventory/shortages?${params.toString()}`);
      setRows(data);
      setQtyById((prev) => {
        const next = new Map(prev);
        for (const r of data.items) {
          if (!next.has(r.product_id)) next.set(r.product_id, r.suggested_qty);
        }
        return next;
      });
      setSupplierById((prev) => {
        const next = new Map(prev);
        for (const r of data.items) {
          if (!next.has(r.product_id)) next.set(r.product_id, r.saved_supplier_id ?? r.last_supplier_id ?? null);
        }
        return next;
      });
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل النواقص");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, debouncedSearch, supplierId, categoryId, statusFilter]);

  useEffect(() => {
    if (!formOpen || editingItemId || formProduct) return;
    const q = formProductQuery.trim();
    if (!q) { setFormProductResults([]); return; }
    let alive = true;
    const t = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await api<{ items: ProductOption[] }>(`/products?search=${encodeURIComponent(q)}&page=1&page_size=8&active=1`);
          if (alive) setFormProductResults(res.items ?? []);
        } catch {
          if (alive) setFormProductResults([]);
        }
      })();
    }, 250);
    return () => { alive = false; window.clearTimeout(t); };
  }, [formOpen, editingItemId, formProduct, formProductQuery]);

  function openAddForm(row?: ShortageRow) {
    setFormError(null);
    setFormProductQuery("");
    setFormProductResults([]);
    setEditingItemId(row?.shortage_item_id ?? null);
    if (row) {
      setFormProduct({ id: row.product_id, name: row.name, barcode: row.barcode, sku: row.sku });
      setFormQty(row.saved_qty_needed ?? row.suggested_qty ?? 1);
      setFormSupplierId(row.saved_supplier_id ? String(row.saved_supplier_id) : "");
      setFormNote(row.saved_note ?? "");
    } else {
      setFormProduct(null);
      setFormQty(1);
      setFormSupplierId("");
      setFormNote("");
    }
    setFormOpen(true);
  }

  async function saveShortage() {
    if (!formProduct || formSaving) return;
    setFormSaving(true);
    setFormError(null);
    try {
      await api("/inventory/shortages/items", {
        method: "POST",
        body: {
          product_id: formProduct.id,
          qty_needed: Math.max(1, Math.floor(formQty || 1)),
          supplier_id: formSupplierId ? Number(formSupplierId) : null,
          note: formNote.trim(),
        },
      });
      toast({ kind: "success", title: "تم الحفظ", message: "تم حفظ الصنف في النواقص." });
      setFormOpen(false);
      setEditingItemId(null);
      setFormProduct(null);
      setFormProductQuery("");
      setFormNote("");
      await load(page);
    } catch (e) {
      setFormError(e instanceof ApiRequestError ? e.messageAr : "تعذر حفظ النواقص");
    } finally {
      setFormSaving(false);
    }
  }

  async function toggleSavedStatus(row: ShortageRow) {
    if (!row.shortage_item_id || rowBusyId) return;
    const next = (row.saved_status ?? "open") === "open" ? "ordered" : "open";
    setRowBusyId(row.shortage_item_id);
    try {
      await api(`/inventory/shortages/items/${row.shortage_item_id}`, { method: "PATCH", body: { status: next } });
      toast({ kind: "success", title: next === "ordered" ? "تم تسجيل الطلب" : "تمت إعادة الفتح", message: row.name });
      await load(page);
    } catch (e) {
      toast({ kind: "error", title: "تعذر التحديث", message: e instanceof ApiRequestError ? e.messageAr : "حاول مرة تانية" });
    } finally {
      setRowBusyId(null);
    }
  }

  async function deleteSaved(row: ShortageRow) {
    if (!row.shortage_item_id || rowBusyId) return;
    setRowBusyId(row.shortage_item_id);
    try {
      await api(`/inventory/shortages/items/${row.shortage_item_id}`, { method: "DELETE" });
      toast({ kind: "success", title: "تم الحذف", message: row.name });
      await load(page);
    } catch (e) {
      toast({ kind: "error", title: "تعذر الحذف", message: e instanceof ApiRequestError ? e.messageAr : "حاول مرة تانية" });
    } finally {
      setRowBusyId(null);
    }
  }

  const pageItems = rows?.items ?? [];
  const total = rows?.total ?? 0;
  const outCount = rows?.out_count ?? 0;
  const lowCount = rows?.low_count ?? 0;
  const allCount = outCount + lowCount;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageAllSelected = pageItems.length > 0 && pageItems.every((r) => selected.has(r.product_id));
  const pageSomeSelected = pageItems.some((r) => selected.has(r.product_id)) && !pageAllSelected;

  const headerCheckRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (headerCheckRef.current) headerCheckRef.current.indeterminate = pageSomeSelected;
  }, [pageSomeSelected]);

  function toggleOne(id: number, suggested: number, supplier: number | null = null) {
    if (!canExport) return;
    setAllResultsSelected(false);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setQtyById((prev) => {
      if (prev.has(id)) return prev;
      const next = new Map(prev);
      next.set(id, suggested);
      return next;
    });
    setSupplierById((prev) => {
      if (prev.has(id)) return prev;
      const next = new Map(prev);
      next.set(id, supplier);
      return next;
    });
  }

  function togglePage(checked: boolean) {
    if (!canExport) return;
    setAllResultsSelected(false);
    setSelected((prev) => {
      const next = new Set(prev);
      for (const r of pageItems) {
        if (checked) next.add(r.product_id);
        else next.delete(r.product_id);
      }
      return next;
    });
    setQtyById((prev) => {
      const next = new Map(prev);
      for (const r of pageItems) {
        if (!next.has(r.product_id)) next.set(r.product_id, r.suggested_qty);
      }
      return next;
    });
    setSupplierById((prev) => {
      const next = new Map(prev);
      for (const r of pageItems) {
        if (!next.has(r.product_id)) next.set(r.product_id, r.saved_supplier_id ?? r.last_supplier_id ?? null);
      }
      return next;
    });
  }

  function setQty(id: number, value: number) {
    setQtyById((prev) => {
      const next = new Map(prev);
      next.set(id, Math.max(1, Math.floor(value || 1)));
      return next;
    });
  }

  async function selectAllResults() {
    setSelectingAll(true);
    try {
      const params = new URLSearchParams();
      params.set("page", "1");
      params.set("page_size", "200");
      params.set("status", statusFilter);
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (supplierId) params.set("supplier_id", supplierId);
      if (categoryId) params.set("category_id", categoryId);
      const data = await api<Page<ShortageRow>>(`/inventory/shortages?${params.toString()}`);
      setSelected((prev) => {
        const next = new Set(prev);
        for (const r of data.items) next.add(r.product_id);
        return next;
      });
      setQtyById((prev) => {
        const next = new Map(prev);
        for (const r of data.items) {
          if (!next.has(r.product_id)) next.set(r.product_id, r.suggested_qty);
        }
        return next;
      });
      setSupplierById((prev) => {
        const next = new Map(prev);
        for (const r of data.items) {
          if (!next.has(r.product_id)) next.set(r.product_id, r.saved_supplier_id ?? r.last_supplier_id ?? null);
        }
        return next;
      });
      if (data.total > data.items.length) {
        setAllResultsSelected(false);
        toast({
          kind: "warning",
          title: "تم تحديد جزء من النتائج",
          message: `تم تحديد ${formatCount(data.items.length)} صنف فقط. فيه أكتر من 200 صنف نواقص، صفّي النتائج وبعدين حدّد الباقي.`,
        });
      } else {
        setAllResultsSelected(true);
      }
    } catch (e) {
      toast({ kind: "error", title: "تعذر تحديد النتائج", message: e instanceof ApiRequestError ? e.messageAr : "حاول مرة تانية" });
    } finally {
      setSelectingAll(false);
    }
  }

  function clearSelection() {
    setSelected(new Set());
    setAllResultsSelected(false);
  }

  async function exportSelected() {
    const ids = [...selected];
    if (ids.length === 0) {
      toast({ kind: "warning", title: "مفيش أصناف محددة", message: "حدد صنفًا واحدًا على الأقل" });
      return;
    }
    const items = ids.map((id) => {
      const supplier = supplierById.get(id);
      return {
        product_id: id,
        qty_requested: Math.max(1, Math.floor(qtyById.get(id) ?? 1)),
        ...(supplier != null ? { supplier_id: supplier } : {}),
      };
    });
    setExporting(true);
    try {
      const blob = await apiBlobPost("/inventory/shortages/export", {
        items,
        include_last_cost: includeLastCost && canViewCost,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "النواقص.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast({ kind: "success", title: "تم تصدير النواقص", message: `تم تجهيز ملف Excel لعدد ${formatCount(items.length)} صنف.` });
    } catch (e) {
      toast({ kind: "error", title: "فشل التصدير", message: e instanceof ApiRequestError ? e.messageAr : "تعذر تصدير النواقص" });
    } finally {
      setExporting(false);
    }
  }

  const selectedCount = selected.size;

  return (
    <div className="space-y-4 pb-24">
      {canManage && (
        <div className="flex items-center justify-between gap-3">
          <div className="text-sm text-slate-600">سجّل الأصناف الناقصة يدويًا وتابع طلبها.</div>
          <Button type="button" variant="ghost" onClick={() => openAddForm()}>
            <Plus className="h-4 w-4" />
            أضف للنواقص
          </Button>
        </div>
      )}

      {canManage && formOpen && (
        <Card>
          <div className="space-y-3">
            <div className="text-sm font-bold text-slate-800">{editingItemId ? "تعديل صنف في النواقص" : "إضافة صنف للنواقص"}</div>
            {formError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{formError}</div>}

            {!editingItemId ? (
              <Field label="الصنف">
                {formProduct ? (
                  <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-800">{formProduct.name}</span>
                    <button type="button" className="text-sm font-semibold text-blue-700 underline underline-offset-2" onClick={() => { setFormProduct(null); setFormProductQuery(""); }}>تغيير</button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <Input value={formProductQuery} onChange={(e) => setFormProductQuery(e.target.value)} placeholder="ابحث باسم المنتج أو الباركود" />
                    {formProductQuery.trim() && formProductResults.length > 0 && (
                      <div className="max-h-48 overflow-auto rounded-lg border border-slate-200 bg-white">
                        {formProductResults.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            className="flex w-full items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 text-right text-sm hover:bg-slate-50 last:border-b-0"
                            onClick={() => { setFormProduct(p); setFormProductResults([]); }}
                          >
                            <span className="truncate text-slate-800">{p.name}</span>
                            <span className="shrink-0 text-xs text-slate-500" dir="ltr">{p.barcode || p.sku || ""}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </Field>
            ) : (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-800">{formProduct?.name}</div>
            )}

            <div className="grid gap-3 md:grid-cols-3">
              <Field label="الكمية المطلوبة">
                <Input type="number" min={1} step={1} value={formQty} onChange={(e) => setFormQty(Math.max(1, Math.floor(Number(e.target.value) || 1)))} />
              </Field>
              <Field label="المورد (اختياري)">
                <Select value={formSupplierId} onChange={(e) => setFormSupplierId(e.target.value)}>
                  <option value="">بدون مورد</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={String(s.id)}>{s.name}</option>
                  ))}
                </Select>
                {suppliersError && (
                  <div className="mt-2 flex items-center gap-2 text-xs text-red-700">
                    <span>{suppliersError}</span>
                    <button type="button" className="font-semibold underline underline-offset-2" onClick={() => void loadSuppliers()} disabled={suppliersLoading}>
                      إعادة المحاولة
                    </button>
                  </div>
                )}
              </Field>
              <Field label="ملاحظة">
                <Input value={formNote} onChange={(e) => setFormNote(e.target.value)} placeholder="ملاحظة (اختياري)" />
              </Field>
            </div>

            <div className="flex items-center gap-2">
              <Button type="button" onClick={() => void saveShortage()} disabled={formSaving || !formProduct}>
                {formSaving ? "جارٍ الحفظ..." : "حفظ في النواقص"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => { if (!formSaving) { setFormOpen(false); setFormError(null); } }} disabled={formSaving}>
                إلغاء
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Card>
        <div className="grid gap-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <Field label="بحث">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث باسم الصنف أو الباركود"
            />
          </Field>
          <Field label="المورد">
            <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">كل الموردين</option>
              <option value="0">بدون مورد</option>
              {suppliers.map((s) => (
                <option key={s.id} value={String(s.id)}>{s.name}</option>
              ))}
            </Select>
            {suppliersError && (
              <div className="mt-2 flex items-center gap-2 text-xs text-red-700">
                <span>{suppliersError}</span>
                <button type="button" className="font-semibold underline underline-offset-2" onClick={() => void loadSuppliers()} disabled={suppliersLoading}>
                  إعادة المحاولة
                </button>
              </div>
            )}
          </Field>
          <Field label="التصنيف">
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">كل التصنيفات</option>
              {categories.map((c) => (
                <option key={c.id} value={String(c.id)}>{c.name}</option>
              ))}
            </Select>
          </Field>
        </div>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        {([
          { key: "all" as const, label: "الكل", count: allCount, active: "bg-slate-900 text-white border-slate-900", idle: "bg-white text-slate-700 border-slate-200 hover:bg-slate-50" },
          { key: "out" as const, label: "نفد", count: outCount, active: "bg-red-600 text-white border-red-600", idle: "bg-white text-red-700 border-red-200 hover:bg-red-50" },
          { key: "low" as const, label: "منخفض", count: lowCount, active: "bg-amber-500 text-white border-amber-500", idle: "bg-white text-amber-700 border-amber-200 hover:bg-amber-50" },
        ]).map((chip) => (
          <button
            key={chip.key}
            type="button"
            onClick={() => setStatusFilter(chip.key)}
            className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-bold transition ${statusFilter === chip.key ? chip.active : chip.idle}`}
          >
            <span>{chip.label}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs ${statusFilter === chip.key ? "bg-white/20 text-white" : "bg-slate-100 text-slate-700"}`}>
              {formatCount(chip.count)}
            </span>
          </button>
        ))}
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm">
          <div className="font-medium text-red-700">{error}</div>
          <button type="button" className="mt-2 font-semibold text-red-700 underline underline-offset-2" onClick={() => void load(page)}>
            إعادة المحاولة
          </button>
        </div>
      )}

      <Card className="p-0 overflow-hidden">
        {loading && !rows ? (
          <div className="p-4 space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-100" />
            ))}
          </div>
        ) : !rows || rows.items.length === 0 ? (
          <div className="py-14 text-center">
            <div className="text-base font-bold text-slate-800">مفيش نواقص دلوقتي</div>
            <div className="mt-1 text-sm text-slate-500">كل الأصناف المتابعة ضمن الحد المطلوب.</div>
          </div>
        ) : (
          <>
            {canExport && pageAllSelected && total > pageItems.length && (
              <div className="border-b border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-900">
                {allResultsSelected ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span>تم تحديد كل النتائج ({formatCount(selectedCount)} صنف).</span>
                    <button type="button" className="font-bold underline underline-offset-2" onClick={clearSelection}>إلغاء التحديد</button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <span>تم تحديد {formatCount(pageItems.length)} صنف في هذه الصفحة.</span>
                    <button type="button" className="font-bold underline underline-offset-2 disabled:opacity-60" onClick={() => void selectAllResults()} disabled={selectingAll}>
                      {selectingAll ? "جارٍ التحديد..." : `تحديد كل الـ ${formatCount(total)} نتيجة`}
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full table-fixed text-sm">
                <colgroup>
                  {canExport && <col className="w-12" />}
                  <col className="w-[28%]" />
                  <col className="w-[10%]" />
                  <col className="w-[10%] hidden md:table-column" />
                  <col className="w-[10%] hidden md:table-column" />
                  <col className="w-[16%]" />
                  <col className="w-[18%]" />
                  {canManage && <col className="w-[14%]" />}
                </colgroup>
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80">
                    {canExport && (
                      <th className="px-3 py-3 text-right">
                        <input
                          ref={headerCheckRef}
                          type="checkbox"
                          aria-label="تحديد كل الأصناف في الصفحة"
                          checked={pageAllSelected}
                          onChange={(e) => togglePage(e.target.checked)}
                        />
                      </th>
                    )}
                    <th className="px-3 py-3 text-right font-semibold text-slate-600">الصنف</th>
                    <th className="px-3 py-3 text-right font-semibold text-slate-600">الكمية الحالية</th>
                    <th className="hidden px-3 py-3 text-right font-semibold text-slate-600 md:table-cell">حد الطلب</th>
                    <th className="hidden px-3 py-3 text-right font-semibold text-slate-600 md:table-cell">الناقص</th>
                    <th className="px-3 py-3 text-right font-semibold text-slate-600">الكمية المطلوبة</th>
                    <th className="px-3 py-3 text-right font-semibold text-slate-600">آخر مورد</th>
                    {canManage && <th className="px-3 py-3 text-right font-semibold text-slate-600">إجراءات</th>}
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((r) => {
                    const checked = selected.has(r.product_id);
                    const qty = qtyById.get(r.product_id) ?? r.suggested_qty;
                    const shortage = Math.max(r.min_qty - r.current_qty, 0);
                    const statusLabel = r.status === "out" ? "نفد" : r.status === "manual" ? "محفوظ" : "منخفض";
                    const statusClass = r.status === "out" ? "bg-red-50 text-red-700" : r.status === "manual" ? "bg-blue-50 text-blue-700" : "bg-amber-50 text-amber-700";
                    const supplierLabel = (r.saved_supplier_name ?? r.last_supplier_name) || "بدون مورد";
                    const savedBusy = rowBusyId === r.shortage_item_id;
                    return (
                      <tr
                        key={r.product_id}
                        className={`border-b border-slate-100 transition ${checked ? "bg-blue-50/70" : "hover:bg-slate-50/70"} ${canExport ? "cursor-pointer" : ""}`}
                        onClick={(e) => {
                          if (!canExport) return;
                          const target = e.target as HTMLElement;
                          if (target.closest("input,button,[data-no-row-toggle='true']")) return;
                          toggleOne(r.product_id, r.suggested_qty, r.saved_supplier_id ?? r.last_supplier_id ?? null);
                        }}
                      >
                        {canExport && (
                          <td className="px-3 py-3 align-middle">
                            <input
                              type="checkbox"
                              aria-label={`تحديد ${r.name}`}
                              checked={checked}
                              onChange={() => toggleOne(r.product_id, r.suggested_qty, r.saved_supplier_id ?? r.last_supplier_id ?? null)}
                              onClick={(e) => e.stopPropagation()}
                            />
                          </td>
                        )}
                        <td className="px-3 py-3 align-middle">
                          <div className="flex min-w-0 items-start gap-2">
                            <div className="min-w-0">
                              <div className="truncate font-medium text-slate-900" title={r.name}>{r.name}</div>
                              {r.barcode ? <div className="mt-0.5 truncate text-xs text-slate-500" dir="ltr">{r.barcode}</div> : null}
                            </div>
                            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${r.status === "out" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-700"}`}>
                              {r.status === "out" ? "نفد" : "منخفض"}
                            </span>
                            {r.saved_status === "ordered" ? <span className="shrink-0 rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-bold text-green-700">تم الطلب</span> : null}
                          </div>
                        </td>
                        <td className="px-3 py-3 align-middle">
                          <bdi dir="ltr" className={`tabular-nums ${r.current_qty === 0 ? "font-bold text-red-700" : r.status === "low" ? "font-semibold text-amber-700" : "text-slate-800"}`}>
                            {formatCount(r.current_qty)}
                          </bdi>
                        </td>
                        <td className="hidden px-3 py-3 align-middle md:table-cell">
                          <bdi dir="ltr" className="tabular-nums text-slate-700">{formatCount(r.min_qty)}</bdi>
                        </td>
                        <td className="hidden px-3 py-3 align-middle md:table-cell">
                          <bdi dir="ltr" className="tabular-nums font-semibold text-slate-800">{formatCount(shortage)}</bdi>
                        </td>
                        <td className="px-3 py-3 align-middle" data-no-row-toggle="true">
                          {canExport && checked ? (
                            <div className="inline-flex items-center rounded-lg border border-slate-300 bg-white">
                              <button
                                type="button"
                                className="flex h-9 w-9 items-center justify-center text-slate-600 hover:bg-slate-50"
                                aria-label={`تقليل الكمية المطلوبة لـ ${r.name}`}
                                onClick={(e) => { e.stopPropagation(); setQty(r.product_id, qty - 1); }}
                              >
                                <Minus className="h-4 w-4" />
                              </button>
                              <input
                                type="number"
                                min={1}
                                step={1}
                                className="h-9 w-14 border-x border-slate-200 text-center text-sm tabular-nums outline-none"
                                value={qty}
                                onChange={(e) => setQty(r.product_id, Number(e.target.value))}
                                onClick={(e) => e.stopPropagation()}
                                aria-label={`الكمية المطلوبة لـ ${r.name}`}
                              />
                              <button
                                type="button"
                                className="flex h-9 w-9 items-center justify-center text-slate-600 hover:bg-slate-50"
                                aria-label={`زيادة الكمية المطلوبة لـ ${r.name}`}
                                onClick={(e) => { e.stopPropagation(); setQty(r.product_id, qty + 1); }}
                              >
                                <Plus className="h-4 w-4" />
                              </button>
                            </div>
                          ) : (
                            <bdi dir="ltr" className="tabular-nums text-slate-400">{formatCount(qtyById.get(r.product_id) ?? r.suggested_qty)}</bdi>
                          )}
                        </td>
                        <td className="px-3 py-3 align-middle">
                          <span className={supplierLabel.trim() ? "text-slate-700" : "text-slate-400"}>
                            {supplierLabel.trim() || "بدون مورد"}
                          </span>
                        </td>
                        {canManage && (
                          <td className="px-3 py-3 align-middle" data-no-row-toggle="true">
                            {r.shortage_item_id ? (
                              <div className="flex flex-wrap items-center gap-2">
                                <button type="button" className="text-xs font-bold text-blue-700 hover:underline disabled:opacity-50" disabled={savedBusy} onClick={(e) => { e.stopPropagation(); void toggleSavedStatus(r); }}>
                                  {(r.saved_status ?? "open") === "open" ? "تم الطلب" : "إعادة فتح"}
                                </button>
                                <button type="button" className="text-xs font-bold text-slate-700 hover:underline disabled:opacity-50" disabled={savedBusy} onClick={(e) => { e.stopPropagation(); openAddForm(r); }}>
                                  تعديل
                                </button>
                                <button type="button" className="text-xs font-bold text-red-600 hover:underline disabled:opacity-50" disabled={savedBusy} onClick={(e) => { e.stopPropagation(); void deleteSaved(r); }}>
                                  حذف
                                </button>
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-4 py-3">
              <div className="text-sm text-slate-600">
                صفحة {formatCount(rows.page)} من {formatCount(totalPages)}
                {" — "}
                إجمالي النواقص {formatCount(total)}
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" variant="ghost" disabled={rows.page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  السابق
                </Button>
                <Button type="button" variant="ghost" disabled={rows.page >= totalPages || loading} onClick={() => setPage((p) => p + 1)}>
                  التالي
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>

      {canExport && selectedCount > 0 && (
        <div className="sticky bottom-3 z-20 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-lg backdrop-blur">
          <div className="flex flex-wrap items-center gap-3">
            <div className="text-sm font-bold text-slate-800">تم تحديد {formatCount(selectedCount)} صنف</div>
            <button type="button" className="text-sm font-medium text-slate-600 underline underline-offset-2 hover:text-slate-900" onClick={clearSelection}>
              إلغاء التحديد
            </button>
            <div className="ms-auto flex flex-wrap items-center gap-3">
              {canViewCost && (
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" checked={includeLastCost} onChange={(e) => setIncludeLastCost(e.target.checked)} />
                  إظهار آخر سعر شراء
                </label>
              )}
              <Button type="button" onClick={() => void exportSelected()} disabled={exporting}>
                <Download className="h-4 w-4" />
                {exporting ? "جارٍ التصدير..." : "تصدير إلى Excel"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
