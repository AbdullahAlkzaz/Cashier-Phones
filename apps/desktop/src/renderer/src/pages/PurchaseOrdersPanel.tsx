import { Fragment, useEffect, useState } from "react";
import { api, ApiRequestError } from "../lib/api";
import { usePermissions } from "../lib/usePermissions";
import { useToast } from "../components/Toast";
import { Button, Card, Field, Input, Modal, Select, arabicDate, formatCount } from "../components/ui";
import { DeviceModelPicker, type DeviceCatalogSuggestion } from "../components/DeviceModelPicker";

type Kind = "products" | "phones";
type PoStatus = "open" | "converted" | "cancelled";
type Supplier = { id: number; name: string; categories?: string | null };
type ProductOption = { id: number; name: string; barcode?: string | null; sku?: string | null };

type PoItem = {
  id: number;
  product_id: number | null;
  product_name: string | null;
  product_sku: string | null;
  device_model_id: number | null;
  device_model_name: string | null;
  device_brand_name: string | null;
  description: string | null;
  qty_ordered: number;
  qty_received: number;
  qty_remaining: number;
  note: string | null;
};

type PoRow = {
  id: number;
  number: number;
  supplier_id: number;
  supplier_name: string;
  kind: Kind;
  status: PoStatus;
  note: string | null;
  created_at: string;
  updated_at: string;
  item_count: number;
  total_ordered: number;
  total_received: number;
  total_remaining: number;
  items?: PoItem[];
};

type Page<T> = { items: T[]; page: number; page_size: number; total: number };

const STATUS_LABEL: Record<PoStatus, string> = {
  open: "مفتوح",
  converted: "مغلق (تم الاستلام)",
  cancelled: "ملغي",
};

function StatusBadge({ status }: { status: PoStatus }) {
  const cls =
    status === "open"
      ? "bg-amber-100 text-amber-800"
      : status === "converted"
        ? "bg-green-100 text-green-800"
        : "bg-slate-100 text-slate-600";
  return <span className={`rounded-full px-2 py-1 text-xs font-semibold ${cls}`}>{STATUS_LABEL[status]}</span>;
}

function kindLabel(kind: Kind) {
  return kind === "phones" ? "هواتف" : "منتجات";
}

export function PurchaseOrdersPanel({ onReceive }: { onReceive?: (orderId: number) => void } = {}) {
  const { can } = usePermissions();
  const canView = can("view.purchase_orders");
  const { toast } = useToast();
  const canManage = can("action.purchase_order.manage");
  const canReceive = can("action.purchase_order.receive");
  const [rows, setRows] = useState<Page<PoRow> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<"" | PoStatus>("");
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [details, setDetails] = useState<Record<number, PoRow>>({});
  const [busyId, setBusyId] = useState<number | null>(null);

  const [suppliers, setSuppliers] = useState<Supplier[]>([]);

  // edit qty
  const [editQty, setEditQty] = useState<Record<number, string>>({});

  // add item (products)
  const [addFor, setAddFor] = useState<PoRow | null>(null);
  const [prodQuery, setProdQuery] = useState("");
  const [prodResults, setProdResults] = useState<ProductOption[]>([]);
  const [prodPick, setProdPick] = useState<ProductOption | null>(null);
  const [addQty, setAddQty] = useState(1);
  const [addSaving, setAddSaving] = useState(false);

  // add model (phones)
  const [addPhoneFor, setAddPhoneFor] = useState<PoRow | null>(null);
  const [addPhoneLines, setAddPhoneLines] = useState<Array<{ localId: string; modelId: number | null; label: string; qty: number }>>([
    { localId: "pl1", modelId: null, label: "", qty: 1 },
  ]);
  const [addPhoneSaving, setAddPhoneSaving] = useState(false);
  const [addPhoneError, setAddPhoneError] = useState<string | null>(null);

  // new phone order
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [phoneSupplierId, setPhoneSupplierId] = useState("");
  const [phoneLines, setPhoneLines] = useState<Array<{ localId: string; modelId: number | null; label: string; qty: number }>>([
    { localId: "l1", modelId: null, label: "", qty: 1 },
  ]);
  const [phoneSaving, setPhoneSaving] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);

  // cancel confirm
  const [cancelTarget, setCancelTarget] = useState<PoRow | null>(null);

  async function load(p = page) {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set("page", String(p));
      params.set("page_size", "20");
      if (status) params.set("status", status);
      const data = await api<Page<PoRow>>(`/purchase-orders?${params.toString()}`);
      setRows(data);
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.messageAr : "تعذر تحميل أوامر الشراء");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { if (canView) void load(page); }, [page, status, canView]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!canView) return;
    void api<any>("/suppliers?page=1&page_size=200")
      .then((res) => {
        const items = Array.isArray(res) ? res : (res?.items ?? []);
        setSuppliers(items.map((s: any) => ({ id: Number(s.id), name: String(s.name), categories: s.categories ?? null })));
      })
      .catch(() => setSuppliers([]));
  }, []);

  async function openDetail(id: number) {
    try {
      const d = await api<PoRow>(`/purchase-orders/${id}`);
      setDetails((prev) => ({ ...prev, [id]: d }));
    } catch (e) {
      toast({ kind: "error", title: "تعذر تحميل الأمر", message: e instanceof ApiRequestError ? e.messageAr : "حاول مرة تانية" });
    }
  }

  async function toggleExpand(id: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    if (!details[id]) await openDetail(id);
  }

  async function refreshOne(id: number) {
    await openDetail(id);
    await load(page);
  }

  async function saveQty(orderId: number, item: PoItem) {
    const raw = editQty[item.id];
    const qty = Math.max(1, Math.floor(Number(raw || item.qty_ordered)));
    if (qty === item.qty_ordered) return;
    setBusyId(item.id);
    try {
      await api(`/purchase-orders/${orderId}/items/${item.id}`, { method: "PATCH", body: { qty_ordered: qty } });
      toast({ kind: "success", title: "تم تحديث الكمية", message: "تم حفظ الكمية الجديدة." });
      await refreshOne(orderId);
    } catch (e) {
      toast({ kind: "error", title: "تعذر التحديث", message: e instanceof ApiRequestError ? e.messageAr : "حاول مرة تانية" });
    } finally {
      setBusyId(null);
    }
  }

  async function removeItem(orderId: number, itemId: number) {
    setBusyId(itemId);
    try {
      await api(`/purchase-orders/${orderId}/items/${itemId}`, { method: "DELETE" });
      toast({ kind: "success", title: "تم حذف الصنف", message: "تم حذف الصنف من أمر الشراء." });
      await refreshOne(orderId);
    } catch (e) {
      toast({ kind: "error", title: "تعذر الحذف", message: e instanceof ApiRequestError ? e.messageAr : "حاول مرة تانية" });
    } finally {
      setBusyId(null);
    }
  }

  async function doCancel(order: PoRow) {
    setBusyId(order.id);
    try {
      await api(`/purchase-orders/${order.id}/cancel`, { method: "POST" });
      toast({ kind: "success", title: "تم إلغاء الأمر", message: "تم إلغاء أمر الشراء." });
      setCancelTarget(null);
      await refreshOne(order.id);
    } catch (e) {
      toast({ kind: "error", title: "تعذر الإلغاء", message: e instanceof ApiRequestError ? e.messageAr : "حاول مرة تانية" });
    } finally {
      setBusyId(null);
    }
  }

  // add product item
  useEffect(() => {
    if (!addFor || addFor.kind !== "products" || prodPick) { if (prodPick) setProdResults([]); return; }
    const q = prodQuery.trim();
    if (!q) { setProdResults([]); return; }
    let alive = true;
    const t = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await api<{ items: ProductOption[] }>(`/products?search=${encodeURIComponent(q)}&page=1&page_size=8&active=1`);
          if (alive) setProdResults(res.items ?? []);
        } catch { if (alive) setProdResults([]); }
      })();
    }, 250);
    return () => { alive = false; window.clearTimeout(t); };
  }, [addFor, prodQuery, prodPick]);

  async function submitAddItem() {
    if (!addFor || addSaving) return;
    setAddSaving(true);
    try {
      if (addFor.kind === "products") {
        if (!prodPick) return;
        await api(`/purchase-orders/${addFor.id}/items`, { method: "POST", body: { items: [{ product_id: prodPick.id, qty_ordered: Math.max(1, Math.floor(addQty || 1)) }] } });
      }
      toast({ kind: "success", title: "تمت إضافة الصنف", message: "تمت إضافة الصنف إلى أمر الشراء." });
      setAddFor(null);
      setProdPick(null);
      setProdQuery("");
      setAddQty(1);
      await refreshOne(addFor.id);
    } catch (e) {
      toast({ kind: "error", title: "تعذر الإضافة", message: e instanceof ApiRequestError ? e.messageAr : "حاول مرة تانية" });
    } finally {
      setAddSaving(false);
    }
  }

  async function submitAddPhoneModels() {
    if (!addPhoneFor || addPhoneSaving) return;
    setAddPhoneError(null);
    const items = addPhoneLines
      .filter((l) => l.modelId && l.qty > 0)
      .map((l) => ({ device_model_id: l.modelId as number, description: l.label, qty_ordered: Math.max(1, Math.floor(l.qty)) }));
    if (items.length === 0) { setAddPhoneError("أضف موديل واحد على الأقل"); return; }
    setAddPhoneSaving(true);
    try {
      await api(`/purchase-orders/${addPhoneFor.id}/items`, { method: "POST", body: { items } });
      toast({ kind: "success", title: "تمت إضافة الموديل", message: "تمت إضافة الموديل إلى أمر الشراء." });
      const id = addPhoneFor.id;
      setAddPhoneFor(null);
      setAddPhoneLines([{ localId: "pl1", modelId: null, label: "", qty: 1 }]);
      await refreshOne(id);
    } catch (e) {
      setAddPhoneError(e instanceof ApiRequestError ? e.messageAr : "تعذر إضافة الموديل");
    } finally {
      setAddPhoneSaving(false);
    }
  }

  // phone order create
  const phoneSuppliers = suppliers.filter((s) => (s.categories ?? "").split(",").map((x) => x.trim()).includes("phones"));

  async function submitPhoneOrder() {
    if (phoneSaving) return;
    setPhoneError(null);
    const supplierId = Number(phoneSupplierId);
    if (!Number.isInteger(supplierId) || supplierId <= 0) { setPhoneError("اختر المورد"); return; }
    const items = phoneLines
      .filter((l) => l.modelId && l.qty > 0)
      .map((l) => ({ device_model_id: l.modelId as number, description: l.label, qty_ordered: Math.max(1, Math.floor(l.qty)) }));
    if (items.length === 0) { setPhoneError("أضف موديل واحد على الأقل"); return; }
    setPhoneSaving(true);
    try {
      await api("/purchase-orders", { method: "POST", body: { supplier_id: supplierId, kind: "phones", items } });
      toast({ kind: "success", title: "تم إنشاء أمر شراء الهواتف", message: "تم حفظ أمر شراء الهواتف." });
      setPhoneOpen(false);
      setPhoneSupplierId("");
      setPhoneLines([{ localId: "l1", modelId: null, label: "", qty: 1 }]);
      setPage(1);
      await load(1);
    } catch (e) {
      setPhoneError(e instanceof ApiRequestError ? e.messageAr : "تعذر إنشاء أمر الشراء");
    } finally {
      setPhoneSaving(false);
    }
  }

  const total = rows?.total ?? 0;
  const pageSize = rows?.page_size ?? 20;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  if (!canView) {
    return <Card className="p-6 text-center text-slate-600">لا تملك صلاحية عرض أوامر الشراء.</Card>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Field label="الحالة">
            <Select value={status} onChange={(e) => { setStatus(e.target.value as any); setPage(1); }}>
              <option value="">كل الحالات</option>
              <option value="open">مفتوح</option>
              <option value="converted">مغلق (تم الاستلام)</option>
              <option value="cancelled">ملغي</option>
            </Select>
          </Field>
        </div>
        {canManage && (
          <Button type="button" onClick={() => { setPhoneError(null); setPhoneOpen(true); }}>
            طلب هواتف جديد
          </Button>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>
      )}

      <Card className="p-0 overflow-hidden">
        {loading ? (
          <div className="p-4 text-sm text-slate-500">جارٍ تحميل أوامر الشراء...</div>
        ) : !rows || rows.items.length === 0 ? (
          <div className="py-14 text-center">
            <div className="text-base font-bold text-slate-800">لا توجد أوامر شراء</div>
            <div className="mt-1 text-sm text-slate-500">أوامر الشراء اللي تحفظها من النواقص هتظهر هنا.</div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-right text-slate-600">
                  <th className="px-3 py-3 font-semibold">رقم الأمر</th>
                  <th className="px-3 py-3 font-semibold">المورد</th>
                  <th className="px-3 py-3 font-semibold">النوع</th>
                  <th className="px-3 py-3 font-semibold">عدد الأصناف</th>
                  <th className="px-3 py-3 font-semibold">التاريخ</th>
                  <th className="px-3 py-3 font-semibold">الحالة</th>
                </tr>
              </thead>
              <tbody>
                {rows.items.map((row) => {
                  const isOpen = expanded.has(row.id);
                  const detail = details[row.id];
                  const items = detail?.items ?? [];
                  return (
                    <Fragment key={row.id}>
                      <tr className="border-b border-slate-100 hover:bg-slate-50 cursor-pointer" onClick={() => void toggleExpand(row.id)}>
                        <td className="px-3 py-3 font-bold text-slate-900">#{row.number}</td>
                        <td className="px-3 py-3 text-slate-800">{row.supplier_name}</td>
                        <td className="px-3 py-3 text-slate-700">{kindLabel(row.kind)}</td>
                        <td className="px-3 py-3 text-slate-700">{formatCount(row.item_count)}</td>
                        <td className="px-3 py-3 text-slate-600">{arabicDate(row.created_at)}</td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-2">
                            <StatusBadge status={row.status} />
                            {canReceive && row.status === "open" && onReceive && (
                              <button type="button" className="rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100" onClick={(e) => { e.stopPropagation(); onReceive(row.id); }}>
                                استلام
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="border-b border-slate-200 bg-slate-50/60">
                          <td colSpan={6} className="px-4 py-3">
                            {!detail ? (
                              <div className="text-sm text-slate-500">جارٍ تحميل التفاصيل...</div>
                            ) : (
                              <div className="space-y-3">
                                <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                                  <table className="w-full text-sm">
                                    <thead>
                                      <tr className="border-b border-slate-200 text-right text-slate-600">
                                        <th className="px-3 py-2 font-semibold">الصنف</th>
                                        <th className="px-3 py-2 font-semibold">مطلوب</th>
                                        <th className="px-3 py-2 font-semibold">مستلم</th>
                                        <th className="px-3 py-2 font-semibold">متبقي</th>
                                        {canManage && detail.status === "open" && <th className="px-3 py-2 font-semibold">إجراء</th>}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {items.map((it) => {
                                        const label = it.product_name ?? it.description ?? [it.device_brand_name, it.device_model_name].filter(Boolean).join(" ") ?? "—";
                                        return (
                                          <tr key={it.id} className="border-b border-slate-100 last:border-b-0">
                                            <td className="px-3 py-2 text-slate-800">{label}</td>
                                            <td className="px-3 py-2">
                                              {canManage && detail.status === "open" ? (
                                                <div className="flex items-center gap-2">
                                                  <input
                                                    type="number"
                                                    min={Math.max(1, Number(it.qty_received))}
                                                    className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-sm"
                                                    value={editQty[it.id] ?? String(it.qty_ordered)}
                                                    onChange={(e) => setEditQty((prev) => ({ ...prev, [it.id]: e.target.value }))}
                                                  />
                                                  <button type="button" className="text-xs font-semibold text-blue-700 underline underline-offset-2" disabled={busyId === it.id} onClick={() => void saveQty(detail.id, it)}>حفظ</button>
                                                </div>
                                              ) : (
                                                <span>{formatCount(it.qty_ordered)}</span>
                                              )}
                                            </td>
                                            <td className="px-3 py-2 text-slate-700">{formatCount(it.qty_received)}</td>
                                            <td className="px-3 py-2 text-slate-700">{formatCount(it.qty_remaining)}</td>
                                            {canManage && detail.status === "open" && (
                                              <td className="px-3 py-2">
                                                <button type="button" className="text-xs font-semibold text-red-700 underline underline-offset-2 disabled:opacity-50" disabled={busyId === it.id || Number(it.qty_received) > 0} onClick={() => void removeItem(detail.id, it.id)}>حذف</button>
                                              </td>
                                            )}
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>

                                {canManage && detail.status === "open" && (
                                  <div className="flex flex-wrap items-center gap-2">
                                    {detail.kind === "products" && (
                                      <Button type="button" variant="ghost" onClick={() => { setAddFor(detail); setProdPick(null); setProdQuery(""); setAddQty(1); }}>إضافة صنف</Button>
                                    )}
                                    {detail.kind === "phones" && (
                                      <Button type="button" variant="ghost" onClick={() => { setAddPhoneFor(detail); setAddPhoneError(null); setAddPhoneLines([{ localId: "pl1", modelId: null, label: "", qty: 1 }]); }}>إضافة موديل</Button>
                                    )}
                                    <Button type="button" variant="ghost" className="text-red-700" onClick={() => setCancelTarget(detail)}>إلغاء الأمر</Button>
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {rows && totalPages > 1 && (
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="text-slate-600">صفحة {formatCount(rows.page)} من {formatCount(totalPages)}</span>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>السابق</Button>
            <Button type="button" variant="ghost" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>التالي</Button>
          </div>
        </div>
      )}

      {/* Add product item modal */}
      <Modal open={!!addFor && addFor.kind === "products"} title="إضافة صنف للأمر" size="sm" mode="form" dirty={!!prodPick || prodQuery.trim().length > 0} onClose={() => { if (!addSaving) { setAddFor(null); setProdPick(null); setProdQuery(""); } }}
        footer={(
          <div className="flex items-center gap-2 justify-end">
            <Button type="button" variant="ghost" onClick={() => { setAddFor(null); setProdPick(null); }} disabled={addSaving}>إلغاء</Button>
            <Button type="button" onClick={() => void submitAddItem()} disabled={addSaving || !prodPick}>{addSaving ? "جارٍ الحفظ..." : "إضافة"}</Button>
          </div>
        )}
      >
        <div className="space-y-3">
          <Field label="الصنف">
            {prodPick ? (
              <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-800">{prodPick.name}</span>
                <button type="button" className="text-sm font-semibold text-blue-700 underline underline-offset-2" onClick={() => { setProdPick(null); setProdQuery(""); }}>تغيير</button>
              </div>
            ) : (
              <div className="space-y-2">
                <Input value={prodQuery} onChange={(e) => setProdQuery(e.target.value)} placeholder="ابحث باسم المنتج أو الباركود" />
                {prodResults.length > 0 && (
                  <div className="max-h-48 overflow-auto rounded-lg border border-slate-200 bg-white">
                    {prodResults.map((p) => (
                      <button key={p.id} type="button" className="flex w-full items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 text-right text-sm hover:bg-slate-50 last:border-b-0" onClick={() => { setProdPick(p); setProdResults([]); }}>
                        <span className="truncate text-slate-800">{p.name}</span>
                        <span className="shrink-0 text-xs text-slate-500" dir="ltr">{p.barcode || p.sku || ""}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Field>
          <Field label="الكمية">
            <Input type="number" min={1} step={1} value={addQty} onChange={(e) => setAddQty(Math.max(1, Math.floor(Number(e.target.value) || 1)))} />
          </Field>
        </div>
      </Modal>

      {/* Add phone models to open order */}
      <Modal open={!!addPhoneFor} title="إضافة موديل لأمر الشراء" size="md" mode="form" dirty={addPhoneLines.some((l) => l.modelId != null || l.label.trim().length > 0)} onClose={() => { if (!addPhoneSaving) { setAddPhoneFor(null); setAddPhoneError(null); } }}
        footer={(
          <div className="flex items-center gap-2 justify-end">
            <Button type="button" variant="ghost" onClick={() => { setAddPhoneFor(null); setAddPhoneError(null); }} disabled={addPhoneSaving}>إلغاء</Button>
            <Button type="button" onClick={() => void submitAddPhoneModels()} disabled={addPhoneSaving}>{addPhoneSaving ? "جارٍ الحفظ..." : "إضافة"}</Button>
          </div>
        )}
      >
        <div className="space-y-4">
          {addPhoneError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{addPhoneError}</div>}
          <div className="space-y-3">
            {addPhoneLines.map((line) => (
              <div key={line.localId} className="grid gap-2 md:grid-cols-[1fr_120px_auto] items-end">
                <DeviceModelPicker
                  label="موديل الجهاز"
                  value={line.label}
                  selectedLabel={line.modelId ? line.label : null}
                  onChangeText={(text) => setAddPhoneLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, label: text, modelId: null } : l))}
                  onPick={(item: DeviceCatalogSuggestion) => setAddPhoneLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, modelId: item.model_id, label: item.label } : l))}
                  placeholder="ابحث عن موديل"
                />
                <Field label="الكمية">
                  <Input type="number" min={1} step={1} value={line.qty} onChange={(e) => setAddPhoneLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, qty: Math.max(1, Math.floor(Number(e.target.value) || 1)) } : l))} />
                </Field>
                <div className="pb-1">
                  <button type="button" className="text-sm font-semibold text-red-700 underline underline-offset-2 disabled:opacity-50" disabled={addPhoneLines.length === 1} onClick={() => setAddPhoneLines((prev) => prev.filter((l) => l.localId !== line.localId))}>حذف السطر</button>
                </div>
              </div>
            ))}
            <Button type="button" variant="ghost" onClick={() => setAddPhoneLines((prev) => [...prev, { localId: `pl${Date.now()}-${Math.random()}`, modelId: null, label: "", qty: 1 }])}>+ إضافة موديل</Button>
          </div>
        </div>
      </Modal>

      {/* New phone order modal */}
      <Modal open={phoneOpen} title="طلب هواتف جديد" size="md" mode="form" dirty={phoneSupplierId !== "" || phoneLines.some((l) => l.modelId != null)} onClose={() => { if (!phoneSaving) setPhoneOpen(false); }}
        footer={(
          <div className="flex items-center gap-2 justify-end">
            <Button type="button" variant="ghost" onClick={() => setPhoneOpen(false)} disabled={phoneSaving}>إلغاء</Button>
            <Button type="button" onClick={() => void submitPhoneOrder()} disabled={phoneSaving}>{phoneSaving ? "جارٍ الحفظ..." : "حفظ أمر الشراء"}</Button>
          </div>
        )}
      >
        <div className="space-y-4">
          {phoneError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{phoneError}</div>}
          <Field label="المورد (هواتف)">
            <Select value={phoneSupplierId} onChange={(e) => setPhoneSupplierId(e.target.value)}>
              <option value="">اختر مورد هواتف</option>
              {phoneSuppliers.map((s) => (
                <option key={s.id} value={String(s.id)}>{s.name}</option>
              ))}
            </Select>
            {phoneSuppliers.length === 0 && <div className="mt-2 text-xs text-amber-700">لا يوجد مورد مصنف للهواتف. أضف موردًا بتصنيف هواتف أولًا.</div>}
          </Field>

          <div className="space-y-3">
            <div className="text-sm font-semibold text-slate-800">الموديلات المطلوبة</div>
            {phoneLines.map((line, idx) => (
              <div key={line.localId} className="grid gap-2 md:grid-cols-[1fr_120px_auto] items-end">
                <DeviceModelPicker
                  label="موديل الجهاز"
                  value={line.label}
                  selectedLabel={line.modelId ? line.label : null}
                  onChangeText={(text) => setPhoneLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, label: text, modelId: null } : l))}
                  onPick={(item: DeviceCatalogSuggestion) => setPhoneLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, modelId: item.model_id, label: item.label } : l))}
                  placeholder="ابحث عن موديل"
                />
                <Field label="الكمية">
                  <Input type="number" min={1} step={1} value={line.qty} onChange={(e) => setPhoneLines((prev) => prev.map((l) => l.localId === line.localId ? { ...l, qty: Math.max(1, Math.floor(Number(e.target.value) || 1)) } : l))} />
                </Field>
                <div className="pb-1">
                  <button type="button" className="text-sm font-semibold text-red-700 underline underline-offset-2 disabled:opacity-50" disabled={phoneLines.length === 1} onClick={() => setPhoneLines((prev) => prev.filter((l) => l.localId !== line.localId))}>حذف</button>
                </div>
              </div>
            ))}
            <Button type="button" variant="ghost" onClick={() => setPhoneLines((prev) => [...prev, { localId: `l${Date.now()}-${Math.random()}`, modelId: null, label: "", qty: 1 }])}>+ إضافة موديل</Button>
          </div>
        </div>
      </Modal>

      <Modal open={!!cancelTarget} title="إلغاء أمر الشراء؟" size="sm" mode="form" dirty={false} onClose={() => { if (!busyId) setCancelTarget(null); }}
        footer={(
          <div className="flex items-center gap-2 justify-end">
            <Button type="button" variant="ghost" onClick={() => setCancelTarget(null)} disabled={!!busyId}>تراجع</Button>
            <Button type="button" className="bg-red-600 hover:bg-red-700" onClick={() => cancelTarget && void doCancel(cancelTarget)} disabled={!!busyId}>{busyId ? "جارٍ الإلغاء..." : "تأكيد الإلغاء"}</Button>
          </div>
        )}
      >
        <div className="text-sm text-slate-600">هيتم إلغاء أمر الشراء رقم #{cancelTarget?.number}. لا يوجد أي تأثير مالي أو مخزني.</div>
      </Modal>
    </div>
  );
}

