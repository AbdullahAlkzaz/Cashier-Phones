import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, Share, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AppText,
  BottomSheet,
  Button,
  EmptyState,
  ErrorBanner,
  FilterChips,
  LoadingState,
  SearchBar,
  StatusChip,
} from "../components/ui";
import { Icon } from "../components/Icon";
import { api, type InventorySummary, type ProductListItem, type ShortageRow } from "../lib/api";
import { cacheAgeLabel } from "../lib/memoryCache";
import { FORBIDDEN_SCREEN_MESSAGE } from "../lib/errors";
import { useAuth } from "../state/AuthProvider";
import { toLatinDigits } from "../repairs/logic";
import { colors, contentBottomPadding, layout, radii, spacing, typeScale } from "../theme";
import { countLabel } from "./logic";
import { FAB_OVERHANG, ListCount, SummaryStrip } from "./parts";
import { useDebounced } from "./useDebounced";
import { usePagedList } from "./usePagedList";
import { FadeIn } from "../components/FadeIn";
import {
  assignSupplierToReview,
  buildReviewExportItems,
  buildReviewWhatsAppText,
  buildShortageUpsertBody,
  buildWhatsAppShortageText,
  clampQty,
  clearShortageSelection,
  emptyShortageSelection,
  groupReviewBySupplier,
  groupSelectedBySupplier,
  isShortageSelected,
  nextShortageStatus,
  normalizeShortageSupplierOptions,
  selectedQtyFor,
  selectedShortageCount,
  setShortageQty,
  shortageExportItems,
  shortageStatusActionLabel,
  supplierConflicts,
  toggleShortagePage,
  toggleShortageRow,
  type ShortageReviewItem,
  type ShortageStatusFilter,
  type ShortageSupplierOption,
  daysSinceOrdered,
} from "./shortageLogic";
import { buildPurchaseOrderCreateBody, groupShortagesBySupplier, openOrderFromError } from "../purchases/purchaseOrdersLogic";
import { ApiError } from "../lib/api";
import { saveAndShareXlsx } from "../lib/download";
import { useFeedback } from "../ui/FeedbackProvider";

const PAGE_SIZE = 50;

const STATUS_FILTERS: Array<{ key: ShortageStatusFilter; label: string }> = [
  { key: "all", label: "الكل" },
  { key: "out", label: "نفد" },
  { key: "low", label: "منخفض" },
  { key: "ordered", label: "تحت الطلب" },
];

export function ShortagesList({
  summary,
  summaryLoading,
  summaryError,
  canViewCost,
  canExport,
  canManage = false,
  shopName,
  onReloadSummary,
}: {
  summary: InventorySummary | null;
  summaryLoading: boolean;
  summaryError: string | null;
  canViewCost: boolean;
  canExport: boolean;
  canManage?: boolean;
  shopName?: string | null;
  onReloadSummary: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { handleError } = useAuth();
  const feedback = useFeedback();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<ShortageStatusFilter>("all");
  const [selection, setSelection] = useState(emptyShortageSelection());
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [busyExport, setBusyExport] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const debounced = useDebounced(toLatinDigits(search.trim()), 300);

  const [addOpen, setAddOpen] = useState(false);
  const [productQuery, setProductQuery] = useState("");
  const [productResults, setProductResults] = useState<ProductListItem[]>([]);
  const [productSearching, setProductSearching] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<ProductListItem | null>(null);
  const [formQty, setFormQty] = useState(1);
  const [formSupplierId, setFormSupplierId] = useState<number | null>(null);
  const [formNote, setFormNote] = useState("");
  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [suppliers, setSuppliers] = useState<ShortageSupplierOption[]>([]);
  const [suppliersLoading, setSuppliersLoading] = useState(false);
  const [suppliersError, setSuppliersError] = useState<string | null>(null);
  const [editingItemId, setEditingItemId] = useState<number | null>(null);
  const [rowBusyId, setRowBusyId] = useState<number | null>(null);

  const [rowMeta, setRowMeta] = useState<Record<number, ShortageRow>>({});
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewItems, setReviewItems] = useState<import("./shortageLogic").ShortageReviewItem[]>([]);
  const [reviewAssign, setReviewAssign] = useState<string>("");
  const [reviewSaveDefault, setReviewSaveDefault] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewNotice, setReviewNotice] = useState<string | null>(null);
  const [reviewConflict, setReviewConflict] = useState<{ count: number; supplierId: number | null; supplierName: string } | null>(null);
  const [pendingExportKind, setPendingExportKind] = useState<null | "excel" | "text">(null);
  const poRequestIdsRef = useRef<Record<number, string>>({});

  const [serverCounts, setServerCounts] = useState<{ out: number; low: number }>({ out: 0, low: 0 });
  const [openOrders, setOpenOrders] = useState<import("../lib/api").PurchaseOrderRow[]>([]);
  const [openOrdersLoading, setOpenOrdersLoading] = useState(false);
  const [openOrdersError, setOpenOrdersError] = useState<string | null>(null);

  const fetchPage = useCallback(
    async (page: number) => {
      if (status === "ordered") {
        // "تحت الطلب" tab shows open purchase orders (display only) — handled separately.
        return { items: [], total: 0 };
      }
      const res = await api.listShortages({ search: debounced, status, page, page_size: PAGE_SIZE });
      setServerCounts({ out: res.out_count ?? 0, low: res.low_count ?? 0 });
      return { items: res.items, total: res.total };
    },
    [debounced, status],
  );
  const paged = usePagedList<ShortageRow>(fetchPage, {
    cacheKey: `shortages:${debounced}:${status}`,
  });

  useEffect(() => {
    if (status !== "ordered") return;
    let alive = true;
    setOpenOrdersLoading(true);
    setOpenOrdersError(null);
    void (async () => {
      try {
        const res = await api.listPurchaseOrders({ status: "open", search: debounced || undefined, page: 1, page_size: 50 });
        if (alive) setOpenOrders(res.items ?? []);
      } catch (e) {
        const view = await handleError(e);
        if (alive && view.message && view.message !== FORBIDDEN_SCREEN_MESSAGE) setOpenOrdersError(view.message);
      } finally {
        if (alive) setOpenOrdersLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [status, debounced, handleError]);

  useEffect(() => {
    setRowMeta((prev) => {
      const next = { ...prev };
      for (const r of paged.items) next[r.product_id] = r;
      return next;
    });
  }, [paged.items]);

  const selectedCount = selectedShortageCount(selection);
  const groups = useMemo(() => groupSelectedBySupplier(selection), [selection]);

  const loadSuppliers = useCallback(async (force = false) => {
    if (suppliersLoading) return;
    if (!force && (suppliers.length > 0 || suppliersError)) return;
    setSuppliersLoading(true);
    setSuppliersError(null);
    try {
      const raw = await api.listShortageSuppliers();
      setSuppliers(normalizeShortageSupplierOptions(raw));
    } catch (err) {
      const view = await handleError(err);
      if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
      if (view.message !== FORBIDDEN_SCREEN_MESSAGE) setSuppliersError("تعذر تحميل الموردين");
    } finally {
      setSuppliersLoading(false);
    }
  }, [handleError, suppliers.length, suppliersError, suppliersLoading]);

  const openAddSheet = useCallback((row?: ShortageRow) => {
    setFormError(null);
    setProductQuery("");
    setProductResults([]);
    setEditingItemId(row?.shortage_item_id ?? null);
    if (row) {
      setSelectedProduct({
        id: row.product_id,
        name: row.name,
        sku: row.sku ?? null,
        barcode: row.barcode ?? null,
        type: "accessory",
        category_name: row.category_name ?? null,
        sale_price: 0,
        min_qty: row.min_qty,
        is_active: true,
        current_qty: row.current_qty,
        stock_status: row.current_qty <= 0 ? "out" : row.current_qty <= row.min_qty ? "low" : "in",
      });
      setFormQty(row.saved_qty_needed ?? row.suggested_qty ?? 1);
      setFormSupplierId(row.saved_supplier_id ?? row.last_supplier_id ?? null);
      setFormNote(row.saved_note ?? "");
    } else {
      setSelectedProduct(null);
      setFormQty(1);
      setFormSupplierId(null);
      setFormNote("");
    }
    setAddOpen(true);
    void loadSuppliers();
  }, [loadSuppliers]);

  useEffect(() => {
    if (!addOpen || editingItemId || selectedProduct) return;
    const q = toLatinDigits(productQuery.trim());
    if (!q) {
      setProductResults([]);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      void (async () => {
        setProductSearching(true);
        try {
          const res = await api.listProducts({ search: q, page: 1, page_size: 8, active: "1" });
          if (alive) setProductResults(res.items ?? []);
        } catch {
          if (alive) setProductResults([]);
        } finally {
          if (alive) setProductSearching(false);
        }
      })();
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [addOpen, editingItemId, productQuery, selectedProduct]);

  const saveShortage = useCallback(async () => {
    if (!selectedProduct || formSaving) return;
    setFormSaving(true);
    setFormError(null);
    try {
      await api.upsertShortageItem(
        buildShortageUpsertBody({
          productId: selectedProduct.id,
          qtyNeeded: formQty,
          supplierId: formSupplierId,
          note: formNote,
        }),
      );
      setAddOpen(false);
      setSelectedProduct(null);
      setProductQuery("");
      setProductResults([]);
      feedback.toast({ message: "تم حفظ الصنف في النواقص", tone: "success" });
      void paged.refresh();
      onReloadSummary();
    } catch (err) {
      const view = await handleError(err);
      if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
      if (view.message !== FORBIDDEN_SCREEN_MESSAGE) setFormError(view.message);
    } finally {
      setFormSaving(false);
    }
  }, [feedback, formNote, formQty, formSaving, formSupplierId, handleError, onReloadSummary, paged, selectedProduct]);

  const toggleSavedStatus = useCallback(async (row: ShortageRow) => {
    if (!row.shortage_item_id || rowBusyId) return;
    const next = nextShortageStatus((row.saved_status ?? "open") as "open" | "ordered");
    setRowBusyId(row.shortage_item_id);
    setActionError(null);
    try {
      await api.setShortageItemStatus(row.shortage_item_id, next);
      feedback.toast({ message: next === "ordered" ? "تم تسجيل الطلب" : "تمت إعادة الفتح", tone: "success" });
      void paged.refresh();
      onReloadSummary();
    } catch (err) {
      const view = await handleError(err);
      if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
      if (view.message !== FORBIDDEN_SCREEN_MESSAGE) setActionError(view.message);
    } finally {
      setRowBusyId(null);
    }
  }, [feedback, handleError, onReloadSummary, paged, rowBusyId]);

  const removeSaved = useCallback(async (row: ShortageRow) => {
    if (!row.shortage_item_id || rowBusyId) return;
    setRowBusyId(row.shortage_item_id);
    setActionError(null);
    try {
      await api.deleteShortageItem(row.shortage_item_id);
      feedback.toast({ message: "تم حذف الصنف من النواقص", tone: "success" });
      void paged.refresh();
      onReloadSummary();
    } catch (err) {
      const view = await handleError(err);
      if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
      if (view.message !== FORBIDDEN_SCREEN_MESSAGE) setActionError(view.message);
    } finally {
      setRowBusyId(null);
    }
  }, [feedback, handleError, onReloadSummary, paged, rowBusyId]);

  const onShareWhatsApp = useCallback(async () => {
    if (selectedCount === 0) {
      setActionError("حدد صنفًا واحدًا على الأقل");
      return;
    }
    setActionError(null);
    const text = buildWhatsAppShortageText({ shopName, selection });
    try {
      await Share.share({ message: text });
    } catch (err) {
      const view = await handleError(err);
      if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
      if (view.message !== FORBIDDEN_SCREEN_MESSAGE) setActionError(view.message);
    }
  }, [handleError, selectedCount, selection, shopName]);

  const onExport = useCallback(async () => {
    if (!canExport) return;
    if (selectedCount === 0) {
      setActionError("حدد صنفًا واحدًا على الأقل");
      return;
    }
    setActionError(null);
    setBusyExport(true);
    try {
      const result = await api.exportShortages({
        items: shortageExportItems(selection),
        include_last_cost: canViewCost,
      });
      await saveAndShareXlsx({
        bytes: result.bytes,
        filename: result.filename ?? "النواقص.xlsx",
        dialogTitle: "مشاركة النواقص",
      });
      feedback.toast({ message: "تم تجهيز ملف النواقص", tone: "success" });
    } catch (err) {
      const view = await handleError(err);
      if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
      if (view.message !== FORBIDDEN_SCREEN_MESSAGE) setActionError(view.message);
    } finally {
      setBusyExport(false);
    }
  }, [canExport, canViewCost, feedback, handleError, selectedCount, selection]);

  const failedSummary = summaryError !== null;
  const outCount = serverCounts.out || (summary?.out_of_stock_products ?? 0);
  const lowCount = serverCounts.low || (summary?.low_stock_products ?? 0);


  const supplierNameById = useMemo(() => new Map(suppliers.map((s) => [s.id, s.name])), [suppliers]);

  const openReview = useCallback(() => {
    const selected = Object.values(selection.selected);
    if (selected.length === 0) { setActionError("حدد صنفًا واحدًا على الأقل"); return; }
    const items: ShortageReviewItem[] = selected.map((s) => {
      const row = rowMeta[s.product_id];
      const lastId = row?.saved_supplier_id ?? row?.last_supplier_id ?? s.last_supplier_id ?? null;
      const lastName = row?.saved_supplier_name ?? row?.last_supplier_name ?? s.last_supplier_name ?? null;
      return {
        product_id: s.product_id,
        name: s.name,
        qty_requested: clampQty(s.qty_requested),
        supplier_id: s.last_supplier_id ?? lastId ?? null,
        last_supplier_id: lastId,
        last_supplier_name: lastName,
        shortage_item_id: row?.shortage_item_id ?? null,
        saved_status: (row?.saved_status ?? null) as "open" | "ordered" | null,
      };
    });
    setReviewItems(items);
    setReviewAssign("");
    setReviewSaveDefault(false);
    setReviewNotice(null);
    setReviewConflict(null);
    setReviewOpen(true);
    void loadSuppliers();
  }, [loadSuppliers, rowMeta, selection.selected]);

  function reviewSupplierName(id: number | null): string {
    if (id == null) return "بدون مورد";
    return supplierNameById.get(id) ?? "مورد";
  }

  function applyAssignToReview(mode: "all" | "missing_only") {
    const supplierId = reviewAssign ? Number(reviewAssign) : null;
    const next = assignSupplierToReview(reviewItems, supplierId, mode);
    const conflicts = supplierId != null ? supplierConflicts(next) : [];
    setReviewItems(next);
    setReviewConflict(conflicts.length > 0 && supplierId != null ? { count: conflicts.length, supplierId, supplierName: reviewSupplierName(supplierId) } : null);
  }

  function resolveReviewConflict(apply: boolean) {
    if (!reviewConflict) return;
    if (apply) setReviewItems((prev) => prev.map((it) => (it.last_supplier_id != null && it.last_supplier_id !== reviewConflict.supplierId ? { ...it, supplier_id: reviewConflict.supplierId } : it)));
    setReviewConflict(null);
  }

  function requestReviewAction(kind: "excel" | "text") {
    if (reviewItems.length === 0 || reviewBusy) return;
    const missingSupplier = reviewItems.filter((it) => it.supplier_id == null).length;
    setReviewNotice(missingSupplier > 0 ? `${missingSupplier} صنف بدون مورد.` : null);
    if (canManage) {
      setPendingExportKind(kind);
      return;
    }
    void runReviewAction(kind, false);
  }

  function newPoRequestId() {
    return `po-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  async function createPurchaseOrdersFromReview(items: ShortageReviewItem[]): Promise<{ ok: number; fail: number; skippedNoSupplier: number }> {
    const { groups, missingSupplierCount } = groupShortagesBySupplier(
      items.map((it) => ({ product_id: it.product_id, name: it.name, qty_requested: it.qty_requested, supplier_id: it.supplier_id })),
      supplierNameById,
    );
    let ok = 0;
    let fail = 0;
    for (const g of groups) {
      const requestId = poRequestIdsRef.current[g.supplier_id] ?? newPoRequestId();
      poRequestIdsRef.current[g.supplier_id] = requestId;
      try {
        await api.createPurchaseOrder(buildPurchaseOrderCreateBody({
          request_id: requestId,
          supplier_id: g.supplier_id,
          kind: "products",
          items: g.items,
        }));
        ok += 1;
      } catch (err) {
        const open = openOrderFromError(err);
        if (open) {
          const addToOpen = await feedback.confirm({
            title: "يوجد أمر شراء مفتوح",
            message: `فيه أمر شراء مفتوح رقم ${open.number} لنفس المورد (${g.supplier_name}). تضيف الأصناف عليه ولا تعمل أمر جديد؟`,
            confirmLabel: "أضيف على المفتوح",
            cancelLabel: "أمر جديد",
            tone: "primary",
          });
          try {
            await api.createPurchaseOrder(buildPurchaseOrderCreateBody({
              request_id: requestId,
              supplier_id: g.supplier_id,
              kind: "products",
              items: g.items,
              ...(addToOpen ? { append_to_order_id: open.id } : { create_new: true }),
            }));
            ok += 1;
            continue;
          } catch (err2) {
            fail += 1;
            const view = await handleError(err2);
            if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return { ok, fail, skippedNoSupplier: missingSupplierCount };
            continue;
          }
        }
        fail += 1;
        const view = await handleError(err);
        if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return { ok, fail, skippedNoSupplier: missingSupplierCount };
      }
    }
    return { ok, fail, skippedNoSupplier: missingSupplierCount };
  }

  async function runReviewAction(kind: "excel" | "text", saveAsPo: boolean) {
    if (reviewItems.length === 0 || reviewBusy) return;
    setPendingExportKind(null);
    setReviewBusy(true);
    let poRes: { ok: number; fail: number; skippedNoSupplier: number } | null = null;
    try {
      if (saveAsPo && canManage) {
        poRes = await createPurchaseOrdersFromReview(reviewItems);
        if (poRes.skippedNoSupplier > 0) {
          setActionError(`${poRes.skippedNoSupplier} صنف بدون مورد لم يُحفظ في أمر شراء.`);
        }
        if (poRes.fail > 0) {
          setActionError(`تم حفظ ${poRes.ok} أمر شراء وباقي ${poRes.fail} فشل. هيكمل التصدير/المشاركة.${poRes.skippedNoSupplier > 0 ? ` (${poRes.skippedNoSupplier} بدون مورد لم يُحفظ)` : ""}`);
        } else if (poRes.ok > 0) {
          feedback.toast({ message: `تم حفظ ${poRes.ok} أمر شراء`, tone: "success" });
        } else if (poRes.ok === 0 && poRes.skippedNoSupplier > 0 && poRes.fail === 0) {
          setActionError(`${poRes.skippedNoSupplier} صنف بدون مورد — لم يتم إنشاء أمر شراء. هيكمل التصدير/المشاركة.`);
        }
      }

      if (reviewSaveDefault && canManage) {
        const changed = reviewItems.filter((it) => it.supplier_id !== it.last_supplier_id);
        for (const it of changed) {
          try {
            await api.upsertShortageItem(buildShortageUpsertBody({ productId: it.product_id, qtyNeeded: it.qty_requested, supplierId: it.supplier_id, note: rowMeta[it.product_id]?.saved_note ?? "" }));
          } catch { /* ignore */ }
        }
      }

      if (kind === "text") {
        const text = buildReviewWhatsAppText({ shopName, items: reviewItems, supplierNameById });
        await Share.share({ message: text });
      } else {
        const result = await api.exportShortages({ items: buildReviewExportItems(reviewItems), include_last_cost: canViewCost });
        await saveAndShareXlsx({ bytes: result.bytes, filename: result.filename ?? "النواقص.xlsx", dialogTitle: "مشاركة النواقص" });
        feedback.toast({ message: "تم تجهيز ملف النواقص", tone: "success" });
      }

      if (saveAsPo && poRes && poRes.fail === 0 && poRes.ok > 0) {
        setSelection(clearShortageSelection());
        poRequestIdsRef.current = {};
      }
      setReviewOpen(false);
      void paged.refresh();
      onReloadSummary();
    } catch (err) {
      const view = await handleError(err);
      if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
      if (view.message !== FORBIDDEN_SCREEN_MESSAGE) setActionError(view.message);
    } finally {
      setReviewBusy(false);
    }
  }
  const renderItem = ({ item, index }: { item: ShortageRow; index: number }) => {
    const selected = isShortageSelected(selection, item.product_id);
    const qty = selectedQtyFor(selection, item);
    const supplier = (item.saved_supplier_name ?? item.last_supplier_name)?.trim() || "بدون مورد";
    const statusChip = item.status === "out"
      ? { tone: "out" as const, label: "نفد" }
      : item.status === "manual"
        ? { tone: "in_progress" as const, label: "محفوظ" }
        : { tone: "low" as const, label: "منخفض" };
    const savedStatus = item.saved_status ?? null;
    const busy = rowBusyId === item.shortage_item_id;
    return (
      <Pressable
        onPress={() => {
          setActionError(null);
          setSelection((cur) => toggleShortageRow(cur, item, !selected));
        }}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: selected }}
        style={[styles.row, index === 0 ? styles.rowFirst : null, selected ? styles.rowSelected : null]}
      >
        <View style={styles.checkCol}>
          <View style={[styles.check, selected ? styles.checkOn : null]}>
            {selected ? <Icon name="check" size={14} color={colors.white} /> : null}
          </View>
        </View>
        <View style={styles.rowBody}>
          <View style={styles.titleLine}>
            <AppText style={styles.rowTitle} numberOfLines={1}>{item.name}</AppText>
            <StatusChip tone={statusChip.tone} label={statusChip.label} />
            {savedStatus === "ordered" ? <StatusChip tone="available" label="تم الطلب" /> : null}
          </View>
          <AppText style={styles.meta} numberOfLines={1}>
            الرصيد: {item.current_qty} · الحد: {item.min_qty}
          </AppText>
          <AppText style={styles.meta} numberOfLines={1}>آخر مورد: {supplier}</AppText>
          {item.saved_status === "ordered" ? (
            <AppText style={styles.meta} numberOfLines={1}>
              {item.ordered_at ? `تحت الطلب من ${item.ordered_at.slice(0, 10)} · منذ ${daysSinceOrdered(item.ordered_at) ?? 0} يوم` : "تحت الطلب"}
            </AppText>
          ) : null}
          {canManage && item.shortage_item_id ? (
            <View style={styles.savedActions}>
              <Pressable
                onPress={() => void toggleSavedStatus(item)}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={`${shortageStatusActionLabel((savedStatus ?? "open") as "open" | "ordered")} ${item.name}`}
                style={styles.savedActionBtn}
              >
                <AppText style={styles.savedActionText}>
                  {busy ? "..." : shortageStatusActionLabel((savedStatus ?? "open") as "open" | "ordered")}
                </AppText>
              </Pressable>
              <Pressable
                onPress={() => openAddSheet(item)}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={`تعديل ${item.name}`}
                style={styles.savedActionBtn}
              >
                <AppText style={styles.savedActionText}>تعديل</AppText>
              </Pressable>
              <Pressable
                onPress={() => void removeSaved(item)}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={`حذف ${item.name} من النواقص`}
                style={styles.savedActionBtn}
              >
                <AppText style={[styles.savedActionText, styles.savedActionDanger]}>حذف</AppText>
              </Pressable>
            </View>
          ) : null}
        </View>
        <View style={styles.qtyCol}>
          <AppText style={styles.qtyLabel}>الكمية</AppText>
          <View style={styles.stepper}>
            <Pressable
              onPress={() => {
                if (!selected) setSelection((cur) => toggleShortageRow(cur, item, true));
                setSelection((cur) => setShortageQty(cur, item, clampQty(qty - 1)));
              }}
              accessibilityRole="button"
              accessibilityLabel={`تقليل كمية ${item.name}`}
              style={styles.stepBtn}
            >
              <Icon name="minus" size={16} color={colors.navy} />
            </Pressable>
            <AppText style={styles.qtyValue}>{qty}</AppText>
            <Pressable
              onPress={() => {
                if (!selected) setSelection((cur) => toggleShortageRow(cur, item, true));
                setSelection((cur) => setShortageQty(cur, item, clampQty(qty + 1)));
              }}
              accessibilityRole="button"
              accessibilityLabel={`زيادة كمية ${item.name}`}
              style={styles.stepBtn}
            >
              <Icon name="plus" size={16} color={colors.navy} />
            </Pressable>
          </View>
        </View>
      </Pressable>
    );
  };

  const header = (
    <View style={styles.listHeader}>
      <SummaryStrip
        cells={[
          {
            key: "out",
            label: "منتهي",
            value: countLabel(outCount, summaryLoading && outCount === 0, failedSummary),
            count: outCount,
            tone: colors.red,
            selected: status === "out",
            onPress: () => setStatus((cur) => (cur === "out" ? "all" : "out")),
          },
          {
            key: "low",
            label: "قارب يخلص",
            value: countLabel(lowCount, summaryLoading && lowCount === 0, failedSummary),
            count: lowCount,
            tone: colors.amber,
            selected: status === "low",
            onPress: () => setStatus((cur) => (cur === "low" ? "all" : "low")),
          },
          {
            key: "selected",
            label: "محدد",
            value: String(selectedCount),
            count: selectedCount,
            tone: colors.brand,
          },
        ]}
        error={summaryError}
        onRetry={onReloadSummary}
      />
      {paged.error ? <ErrorBanner message={paged.error} onPress={() => paged.setError(null)} /> : null}
      {actionError ? <ErrorBanner message={actionError} onPress={() => setActionError(null)} /> : null}
      <View style={styles.actionsRow}>
        {canManage ? (
          <View style={styles.actionBtn}>
            <Button label="أضف للنواقص" tone="secondary" icon="plus" onPress={() => openAddSheet()} />
          </View>
        ) : null}
        <View style={styles.actionBtn}>
          <Button label="مراجعة ومشاركة" tone="primary" icon="share-2" onPress={openReview} disabled={selectedCount === 0} />
        </View>
      </View>
      <View style={styles.actionsRow}>
        <View style={styles.actionBtn}>
          <Button label="حسب المورد" tone="secondary" icon="users" onPress={() => setGroupsOpen(true)} disabled={selectedCount === 0} />
        </View>
        {selectedCount > 0 ? (
          <View style={styles.actionBtn}>
            <Button label="مسح التحديد" tone="quiet" onPress={() => setSelection(clearShortageSelection())} />
          </View>
        ) : null}
      </View>
      {paged.lastUpdatedAt ? (
        <AppText style={styles.updated}>آخر تحديث: {cacheAgeLabel(paged.lastUpdatedAt, Date.now())}</AppText>
      ) : null}
      {paged.revalidating ? <AppText style={styles.updated}>جارٍ تحديث القائمة...</AppText> : null}
      <ListCount text={`${paged.total} صنف ناقص`} />
    </View>
  );

  return (
    <View style={styles.root}>
      <View style={styles.top}>
        <SearchBar value={search} onChangeText={setSearch} placeholder={status === "ordered" ? "بحث في أوامر الشراء..." : "بحث باسم الصنف أو الباركود"} />
        <FilterChips
          items={STATUS_FILTERS}
          selected={status}
          onSelect={(key) => setStatus(key as ShortageStatusFilter)}
        />
      </View>

      {status === "ordered" ? (
        <>
          {openOrdersError ? <ErrorBanner message={openOrdersError} onPress={() => setOpenOrdersError(null)} /> : null}
          {openOrdersLoading ? <LoadingState variant="list" /> : null}
          {!openOrdersLoading ? (
            <FlatList
              data={openOrders}
              keyExtractor={(item) => String(item.id)}
              ListHeaderComponent={
                <View style={{ paddingHorizontal: layout.screenPaddingHorizontal, paddingVertical: spacing.sm }}>
                  <ListCount text={`${openOrders.length} أمر شراء مفتوح`} />
                  <AppText style={styles.meta}>عرض فقط — الاستلام من شاشة المشتريات.</AppText>
                </View>
              }
              ListEmptyComponent={<EmptyState message="لا توجد أوامر شراء مفتوحة" />}
              contentContainerStyle={{ paddingBottom: contentBottomPadding({ bottomInset: insets.bottom, fabHeight: FAB_OVERHANG }) }}
              renderItem={({ item }) => (
                <View style={[styles.row, styles.rowFirst]}>
                  <View style={styles.rowBody}>
                    <View style={styles.titleLine}>
                      <AppText style={styles.rowTitle} numberOfLines={1}>#{item.number} — {item.supplier_name}</AppText>
                      <StatusChip tone="in_progress" label="مفتوح" />
                    </View>
                    <AppText style={styles.meta} numberOfLines={1}>
                      {item.kind === "phones" ? "هواتف" : "منتجات"} · {item.item_count} صنف · مطلوب {item.total_ordered} · مستلم {item.total_received} · متبقي {item.total_remaining}
                    </AppText>
                    <AppText style={styles.meta} numberOfLines={1}>{item.created_at.slice(0, 10)}</AppText>
                  </View>
                </View>
              )}
            />
          ) : null}
        </>
      ) : (
        <>
          {paged.initialLoading ? <LoadingState variant="list" /> : null}

          {!paged.initialLoading ? (
            <FlatList
              data={paged.items}
              keyExtractor={(item) => String(item.product_id)}
              renderItem={({ item, index }) => <FadeIn delayMs={Math.min(index, 6) * 20}>{renderItem({ item, index })}</FadeIn>}
              ListHeaderComponent={header}
              ListEmptyComponent={<EmptyState message={search.trim() || status !== "all" ? "لا توجد نتائج مطابقة" : "لا توجد نواقص حالياً"} />}
              refreshControl={<RefreshControl refreshing={paged.refreshing} onRefresh={() => { void paged.refresh(); onReloadSummary(); }} />}
              onEndReached={paged.loadMore}
              onEndReachedThreshold={0.4}
              contentContainerStyle={{ paddingBottom: contentBottomPadding({ bottomInset: insets.bottom, fabHeight: FAB_OVERHANG }) }}
              style={paged.revalidating ? styles.dimmed : undefined}
            />
          ) : null}
        </>
      )}

      <BottomSheet visible={groupsOpen} onClose={() => setGroupsOpen(false)} title="النواقص حسب المورد">
        {groups.length === 0 ? <EmptyState message="لم تحدد أي أصناف بعد" /> : null}
        {groups.map((group) => (
          <View key={group.key} style={styles.groupCard}>
            <View style={styles.groupHeader}>
              <AppText style={styles.groupTitle}>{group.label}</AppText>
              <StatusChip tone="in_progress" label={`${group.items.length} صنف`} />
            </View>
            {group.items.map((item) => (
              <View key={item.product_id} style={styles.groupRow}>
                <AppText style={styles.groupItem} numberOfLines={1}>{item.name}</AppText>
                <AppText style={styles.groupQty}>× {item.qty_requested}</AppText>
              </View>
            ))}
          </View>
        ))}
      </BottomSheet>

      <BottomSheet
        visible={reviewOpen}
        onClose={() => {
          if (!reviewBusy) setReviewOpen(false);
        }}
        title="مراجعة قبل المشاركة"
        footer={
          <View style={styles.reviewFooter}>
            {reviewItems.some((it) => it.supplier_id == null) ? (
              <ErrorBanner message="فيه أصناف بدون مورد — هتتشارك/تتصدّر ضمن بدون مورد." onPress={() => {}} />
            ) : null}

            {canManage ? (
              <Pressable
                onPress={() => setReviewSaveDefault((v) => !v)}
                style={styles.saveDefaultRow}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: reviewSaveDefault }}
              >
                <View style={[styles.check, reviewSaveDefault ? styles.checkOn : null]}>
                  {reviewSaveDefault ? <Icon name="check" size={14} color={colors.white} /> : null}
                </View>
                <AppText style={styles.meta}>احفظ المورد كاختيار دائم للأصناف اللي غيّرتها</AppText>
              </Pressable>
            ) : null}

            <View style={styles.actionsRow}>
              <View style={styles.actionBtn}>
                <Button
                  label="مشاركة النص"
                  tone="secondary"
                  icon="share-2"
                  onPress={() => requestReviewAction("text")}
                  disabled={reviewBusy || reviewItems.length === 0}
                />
              </View>
              <View style={styles.actionBtn}>
                <Button
                  label={reviewBusy ? "جارٍ..." : "حفظ/مشاركة Excel"}
                  tone="primary"
                  icon="download"
                  onPress={() => requestReviewAction("excel")}
                  disabled={reviewBusy || reviewItems.length === 0}
                  loading={reviewBusy}
                />
              </View>
            </View>
          </View>
        }
      >
        {reviewNotice ? <ErrorBanner message={reviewNotice} onPress={() => setReviewNotice(null)} /> : null}
        <View style={styles.fieldBlock}>
          <AppText style={styles.fieldLabel}>عيّن الكل لـ...</AppText>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.supplierChips}>
            <Pressable onPress={() => setReviewAssign("")} style={[styles.supplierChip, reviewAssign === "" ? styles.supplierChipOn : null]} accessibilityRole="button">
              <AppText style={[styles.supplierChipText, reviewAssign === "" ? styles.supplierChipTextOn : null]}>بدون مورد</AppText>
            </Pressable>
            {suppliers.map((sup) => (
              <Pressable key={sup.id} onPress={() => setReviewAssign(String(sup.id))} style={[styles.supplierChip, reviewAssign === String(sup.id) ? styles.supplierChipOn : null]} accessibilityRole="button">
                <AppText style={[styles.supplierChipText, reviewAssign === String(sup.id) ? styles.supplierChipTextOn : null]} numberOfLines={1}>{sup.name}</AppText>
              </Pressable>
            ))}
          </ScrollView>
          <View style={styles.actionsRow}>
            <View style={styles.actionBtn}><Button label="طبّق على الكل" tone="secondary" onPress={() => applyAssignToReview("all")} /></View>
            <View style={styles.actionBtn}><Button label="على اللي بدون مورد" tone="secondary" onPress={() => applyAssignToReview("missing_only")} /></View>
          </View>
        </View>

        {reviewConflict ? (
          <View style={styles.conflictBox}>
            <AppText style={styles.conflictText}>{reviewConflict.count} صنف اشتريتها قبل كده من مورد آخر</AppText>
            <View style={styles.actionsRow}>
              <View style={styles.actionBtn}><Button label="غيّر الكل للمورد المختار" tone="primary" onPress={() => resolveReviewConflict(true)} /></View>
              <View style={styles.actionBtn}><Button label="سيبها" tone="secondary" onPress={() => resolveReviewConflict(false)} /></View>
            </View>
          </View>
        ) : null}

        <View style={styles.groupCard}>
          {groupReviewBySupplier(reviewItems, supplierNameById).map((g) => (
            <View key={g.key} style={styles.groupRow}><AppText style={styles.groupItem}>{g.label}</AppText><AppText style={styles.groupQty}>{g.count}</AppText></View>
          ))}
        </View>

        <ScrollView
          style={styles.reviewList}
          contentContainerStyle={styles.reviewListContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {reviewItems.map((it) => {
            const conflict = it.supplier_id != null && it.last_supplier_id != null && it.supplier_id !== it.last_supplier_id;
            return (
              <View key={it.product_id} style={styles.reviewRow}>
                <View style={{ flex: 1, gap: 4 }}>
                  <AppText style={styles.rowTitle} numberOfLines={1}>{it.name}</AppText>
                  <AppText style={styles.meta} numberOfLines={1}>آخر/محفوظ: {it.last_supplier_name || "بدون مورد"}</AppText>
                  {conflict ? <AppText style={styles.conflictInline}>مختلف عن آخر مورد</AppText> : null}
                </View>
                <View style={styles.qtyCol}>
                  <View style={styles.stepper}>
                    <Pressable onPress={() => setReviewItems((prev) => prev.map((x) => x.product_id === it.product_id ? { ...x, qty_requested: clampQty(x.qty_requested - 1) } : x))} accessibilityRole="button" accessibilityLabel={`تقليل ${it.name}`} style={styles.stepBtn}><Icon name="minus" size={16} color={colors.navy} /></Pressable>
                    <AppText style={styles.qtyValue}>{it.qty_requested}</AppText>
                    <Pressable onPress={() => setReviewItems((prev) => prev.map((x) => x.product_id === it.product_id ? { ...x, qty_requested: clampQty(x.qty_requested + 1) } : x))} accessibilityRole="button" accessibilityLabel={`زيادة ${it.name}`} style={styles.stepBtn}><Icon name="plus" size={16} color={colors.navy} /></Pressable>
                  </View>
                  <Pressable onPress={() => setReviewItems((prev) => prev.filter((x) => x.product_id !== it.product_id))} accessibilityRole="button" accessibilityLabel={`إزالة ${it.name} من المراجعة`} style={styles.removeReviewBtn}>
                    <AppText style={styles.removeReviewText}>إزالة</AppText>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </ScrollView>
      </BottomSheet>

      <BottomSheet visible={pendingExportKind !== null} onClose={() => { if (!reviewBusy) setPendingExportKind(null); }} title="احفظ كأمر شراء؟">
        <AppText style={styles.selectedProductName}>احفظ كأمر شراء؟</AppText>
        <AppText style={styles.meta}>قبل التصدير/المشاركة: لو وافقت هنعمل أمر شراء لكل مورد بالأصناف اللي ليها مورد (بنفس الكميات). الطلبات بتتبعت مرة واحدة لكل مورد ولو فشل ممكن تعيد المحاولة بأمان.</AppText>
        {(() => {
          const missing = reviewItems.filter((it) => it.supplier_id == null).length;
          return missing > 0 ? <ErrorBanner message={`${missing} صنف بدون مورد لن يُحفظ في أمر الشراء (هيفضل في التصدير/المشاركة فقط).`} onPress={() => {}} /> : null;
        })()}
        <View style={styles.actionsRow}>
          <View style={styles.actionBtn}><Button label="لا، كمل" tone="secondary" onPress={() => { if (pendingExportKind) void runReviewAction(pendingExportKind, false); }} disabled={reviewBusy} /></View>
          <View style={styles.actionBtn}><Button label={reviewBusy ? "جارٍ التنفيذ..." : "نعم، احفظ وكمل"} tone="primary" onPress={() => { if (pendingExportKind) void runReviewAction(pendingExportKind, true); }} disabled={reviewBusy || reviewItems.length === 0} loading={reviewBusy} /></View>
        </View>
      </BottomSheet>

      <BottomSheet
        visible={addOpen}
        onClose={() => {
          if (!formSaving) setAddOpen(false);
        }}
        title={editingItemId ? "تعديل صنف في النواقص" : "إضافة للنواقص"}
      >
        {formError ? <ErrorBanner message={formError} onPress={() => setFormError(null)} /> : null}

        {!editingItemId ? (
          <View style={styles.fieldBlock}>
            <AppText style={styles.fieldLabel}>الصنف</AppText>
            {selectedProduct ? (
              <View style={styles.selectedProductRow}>
                <AppText style={styles.selectedProductName} numberOfLines={1}>{selectedProduct.name}</AppText>
                <Pressable onPress={() => { setSelectedProduct(null); setProductQuery(""); }} accessibilityRole="button" accessibilityLabel="تغيير الصنف">
                  <AppText style={styles.changeLink}>تغيير</AppText>
                </Pressable>
              </View>
            ) : (
              <View style={{ gap: spacing.sm }}>
                <SearchBar value={productQuery} onChangeText={setProductQuery} placeholder="ابحث عن منتج" />
                {productSearching ? <AppText style={styles.meta}>جارٍ البحث...</AppText> : null}
                {productResults.map((p) => (
                  <Pressable key={p.id} onPress={() => { setSelectedProduct(p); setProductResults([]); }} style={styles.productPickRow} accessibilityRole="button">
                    <AppText style={styles.productPickName} numberOfLines={1}>{p.name}</AppText>
                    <AppText style={styles.meta} numberOfLines={1}>{p.barcode || p.sku || ""}</AppText>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
        ) : (
          <AppText style={styles.selectedProductName} numberOfLines={2}>{selectedProduct?.name}</AppText>
        )}

        <View style={styles.fieldBlock}>
          <AppText style={styles.fieldLabel}>الكمية المطلوبة</AppText>
          <View style={styles.stepper}>
            <Pressable
              onPress={() => setFormQty((q) => clampQty(q - 1))}
              accessibilityRole="button"
              accessibilityLabel="تقليل الكمية"
              style={styles.stepBtn}
            >
              <Icon name="minus" size={16} color={colors.navy} />
            </Pressable>
            <AppText style={styles.qtyValue}>{formQty}</AppText>
            <Pressable
              onPress={() => setFormQty((q) => clampQty(q + 1))}
              accessibilityRole="button"
              accessibilityLabel="زيادة الكمية"
              style={styles.stepBtn}
            >
              <Icon name="plus" size={16} color={colors.navy} />
            </Pressable>
          </View>
        </View>

        <View style={styles.fieldBlock}>
          <AppText style={styles.fieldLabel}>المورد (اختياري)</AppText>
          {suppliersLoading ? <AppText style={styles.meta}>جارٍ تحميل الموردين...</AppText> : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.supplierChips}>
              <Pressable
                onPress={() => setFormSupplierId(null)}
                style={[styles.supplierChip, formSupplierId === null ? styles.supplierChipOn : null]}
                accessibilityRole="button"
                accessibilityState={{ selected: formSupplierId === null }}
              >
                <AppText style={[styles.supplierChipText, formSupplierId === null ? styles.supplierChipTextOn : null]}>بدون مورد</AppText>
              </Pressable>
              {suppliers.map((s) => {
                const selected = formSupplierId === s.id;
                return (
                  <Pressable
                    key={s.id}
                    onPress={() => setFormSupplierId(s.id)}
                    style={[styles.supplierChip, selected ? styles.supplierChipOn : null]}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                  >
                    <AppText style={[styles.supplierChipText, selected ? styles.supplierChipTextOn : null]} numberOfLines={1}>{s.name}</AppText>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
          {suppliersError ? (
            <View style={styles.inlineErrorRow}>
              <AppText style={styles.inlineErrorText}>{suppliersError}</AppText>
              <Pressable onPress={() => void loadSuppliers(true)} accessibilityRole="button" accessibilityLabel="إعادة محاولة تحميل الموردين">
                <AppText style={styles.retryLink}>إعادة المحاولة</AppText>
              </Pressable>
            </View>
          ) : null}
        </View>

        <View style={styles.fieldBlock}>
          <AppText style={styles.fieldLabel}>ملاحظة</AppText>
          <TextInput
            value={formNote}
            onChangeText={setFormNote}
            placeholder="ملاحظة (اختياري)"
            placeholderTextColor={colors.muted}
            style={styles.noteInput}
            multiline
          />
        </View>

        <Button
          label={formSaving ? "جارٍ الحفظ..." : "حفظ"}
          tone="primary"
          icon="check"
          onPress={() => void saveShortage()}
          loading={formSaving}
          disabled={formSaving || !selectedProduct}
        />
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  top: { paddingHorizontal: layout.screenPaddingHorizontal, gap: spacing.sm, paddingBottom: spacing.sm },
  listHeader: { paddingTop: spacing.xs, paddingBottom: spacing.sm, gap: spacing.sm },
  actionsRow: {
    flexDirection: "row",
    gap: spacing.sm,
    paddingHorizontal: layout.screenPaddingHorizontal,
  },
  actionBtn: { flex: 1 },
  actionBtnWide: { flex: 2 },
  updated: { color: colors.muted, ...typeScale.caption, paddingHorizontal: layout.screenPaddingHorizontal },
  dimmed: { opacity: 0.75 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.white,
    paddingHorizontal: layout.screenPaddingHorizontal,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  rowFirst: { borderTopWidth: 1, borderTopColor: colors.lineSoft },
  rowSelected: { backgroundColor: colors.brandSoft },
  checkCol: { width: 28, alignItems: "center" },
  check: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.line,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.white,
  },
  checkOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  rowBody: { flex: 1, gap: 2 },
  titleLine: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  rowTitle: { flex: 1, color: colors.text, ...typeScale.section },
  meta: { color: colors.muted, ...typeScale.secondary },
  qtyCol: { alignItems: "center", gap: 4, minWidth: 112 },
  qtyLabel: { color: colors.muted, ...typeScale.caption },
  stepper: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  qtyValue: { minWidth: 28, textAlign: "center", color: colors.navy, ...typeScale.label, fontWeight: "800" },
  stepBtn: {
    width: 44,
    height: 44,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  savedActions: { flexDirection: "row", gap: spacing.md, marginTop: 4, flexWrap: "wrap" },
  savedActionBtn: { minHeight: 44, justifyContent: "center" },
  savedActionText: { color: colors.brandDark, ...typeScale.label, fontWeight: "700" },
  savedActionDanger: { color: colors.red },
  fieldBlock: { gap: 6 },
  fieldLabel: { color: colors.text, ...typeScale.label, fontWeight: "700" },
  inlineErrorRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flexWrap: "wrap" },
  inlineErrorText: { color: colors.red, ...typeScale.secondary },
  retryLink: { color: colors.brand, ...typeScale.label, fontWeight: "700", textDecorationLine: "underline" },
  supplierChips: { gap: spacing.sm, paddingVertical: 4 },
  supplierChip: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  supplierChipOn: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  supplierChipText: { color: colors.text, ...typeScale.label },
  supplierChipTextOn: { color: colors.brandDark, fontWeight: "800" },
  noteInput: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.text,
    backgroundColor: colors.white,
    textAlignVertical: "top",
  },
  selectedProductRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  selectedProductName: { flex: 1, color: colors.text, ...typeScale.section },
  changeLink: { color: colors.brand, ...typeScale.label, fontWeight: "700" },
  productPickRow: {
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
    gap: 2,
  },
  productPickName: { color: colors.text, ...typeScale.body },
  groupCard: {
    backgroundColor: colors.graySoft,
    borderRadius: radii.card,
    padding: spacing.md,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.lineSoft,
  },
  groupHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  groupTitle: { color: colors.text, ...typeScale.section, fontWeight: "800" },
  groupRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  groupItem: { flex: 1, color: colors.text, ...typeScale.body },
  groupQty: { color: colors.navy, ...typeScale.label, fontWeight: "800" },
  reviewList: { flexShrink: 1 },
  reviewListContent: { paddingBottom: spacing.xs },
  reviewFooter: { gap: spacing.md },
  reviewRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  conflictBox: { backgroundColor: colors.graySoft, borderRadius: radii.card, padding: spacing.md, gap: spacing.sm, borderWidth: 1, borderColor: colors.lineSoft },
  conflictText: { color: colors.text, ...typeScale.label, fontWeight: "700" },
  conflictInline: { color: colors.muted, ...typeScale.caption, fontWeight: "700" },
  saveDefaultRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 44 },
  removeReviewBtn: { marginTop: spacing.xs, paddingVertical: 6, paddingHorizontal: 8, minHeight: 32, justifyContent: "center" },
  removeReviewText: { color: colors.muted, ...typeScale.caption, fontWeight: "700" },
});
