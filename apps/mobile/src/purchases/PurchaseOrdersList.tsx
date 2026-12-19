import { useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AppText,
  BottomSheet,
  Button,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingState,
  SearchBar,
  StatusChip,
} from "../components/ui";
import { Icon } from "../components/Icon";
import { DeviceModelPicker } from "../components/DeviceModelPicker";
import {
  api,
  ApiError,
  type PurchaseOrderItem,
  type PurchaseOrderRow,
  type PurchaseOrderStatus,
} from "../lib/api";
import { useAuth } from "../state/AuthProvider";
import { usePermissions } from "../state/PermissionsProvider";
import { colors, contentBottomPadding, layout, radii, spacing, statusColors, typeScale } from "../theme";
import { useDebounced } from "../inventory/useDebounced";
import { usePagedList } from "../inventory/usePagedList";
import { ActiveTags, ChipWrap, FAB_OVERHANG, ListCount } from "../inventory/parts";
import { useFeedback } from "../ui/FeedbackProvider";
import { toLatinDigits } from "../repairs/logic";
import { consumeAddPhoneOrder, onAddPhoneOrderRequest } from "./intent";
import {
  buildPhoneOrderCreateBody,
  poLineStatus,
  poLineStatusCounts,
  poLineStatusLabel,
  poLineStatusTone,
  poStatusLabel,
  poStatusTone,
  purchaseOrderKindLabel,
  type PoLineStatus,
} from "./purchaseOrdersLogic";

const PAGE_SIZE = 20;

const STATUS_OPTIONS: Array<{ key: "" | PurchaseOrderStatus; label: string }> = [
  { key: "", label: "الكل" },
  { key: "open", label: "مفتوح" },
  { key: "converted", label: "مغلق" },
  { key: "cancelled", label: "ملغي" },
];

type SupplierOption = { id: number; name: string; categories?: string | null };

type ProductPick = { id: number; name: string; barcode?: string | null; sku?: string | null };

export function PurchaseOrdersList({ refreshSignal = 0, onReceive }: { refreshSignal?: number; onReceive?: (orderId: number) => void }) {
  const insets = useSafeAreaInsets();
  const { handleError } = useAuth();
  const { can } = usePermissions();
  const feedback = useFeedback();
  const canManage = can("action.purchase_order.manage");
  const canReceive = can("action.purchase_order.receive");

  const [search, setSearch] = useState("");
  const debounced = useDebounced(search.trim(), 300);
  const [status, setStatus] = useState<"" | PurchaseOrderStatus>("");
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [details, setDetails] = useState<Record<number, PurchaseOrderRow>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // edit qty
  const [editItem, setEditItem] = useState<{ orderId: number; item: PurchaseOrderItem } | null>(null);
  const [editQty, setEditQty] = useState("");

  // add product item
  const [addFor, setAddFor] = useState<PurchaseOrderRow | null>(null);
  const [prodQuery, setProdQuery] = useState("");
  const [prodResults, setProdResults] = useState<ProductPick[]>([]);
  const [prodPick, setProdPick] = useState<ProductPick | null>(null);
  const [addQty, setAddQty] = useState("1");

  // new phone order
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [suppliersLoaded, setSuppliersLoaded] = useState(false);
  const [phoneSupplierId, setPhoneSupplierId] = useState<number | null>(null);
  const [phoneModelId, setPhoneModelId] = useState<number | null>(null);
  const [phoneModelLabel, setPhoneModelLabel] = useState("");
  const [phoneQty, setPhoneQty] = useState("1");
  const [phoneSaving, setPhoneSaving] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);

  const fetchPage = useCallback(
    (page: number) =>
      api.listPurchaseOrders({
        search: debounced || undefined,
        status: status || undefined,
        page,
        page_size: PAGE_SIZE,
      }),
    [debounced, status],
  );
  const list = usePagedList<PurchaseOrderRow>(fetchPage, {
    cacheKey: `po:${debounced}:${status}`,
  });

  useEffect(() => {
    if (refreshSignal > 0) list.refresh();
  }, [refreshSignal, list.refresh]);

  const loadDetail = useCallback(async (id: number) => {
    try {
      const d = await api.getPurchaseOrder(id);
      setDetails((prev) => ({ ...prev, [id]: d }));
    } catch (e) {
      const view = await handleError(e);
      if (view.message) setActionError(view.message);
    }
  }, [handleError]);

  const toggleExpand = useCallback(async (id: number) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    if (!details[id]) await loadDetail(id);
  }, [details, loadDetail]);

  const refreshOne = useCallback(async (id: number) => {
    await loadDetail(id);
    list.refresh();
  }, [loadDetail, list.refresh]);

  // suppliers (lazy)
  const ensureSuppliers = useCallback(async () => {
    if (suppliersLoaded) return;
    try {
      const raw = await api.listSuppliers({ status: "active" });
      const arr = Array.isArray(raw) ? raw : Array.isArray((raw as any)?.items) ? (raw as any).items : [];
      setSuppliers(arr.map((s: any) => ({ id: Number(s.id), name: String(s.name ?? ""), categories: s.categories ?? null })));
      setSuppliersLoaded(true);
    } catch {
      setSuppliers([]);
      setSuppliersLoaded(true);
    }
  }, [suppliersLoaded]);

  useEffect(() => {
    if (consumeAddPhoneOrder() && canManage) {
      setPhoneError(null);
      setPhoneOpen(true);
      void ensureSuppliers();
    }
  }, [canManage, ensureSuppliers]);

  useEffect(
    () =>
      onAddPhoneOrderRequest(() => {
        if (!canManage) return;
        if (!consumeAddPhoneOrder()) return;
        setPhoneError(null);
        setPhoneOpen(true);
        void ensureSuppliers();
      }),
    [canManage, ensureSuppliers],
  );

  useEffect(() => {
    if (!addFor || addFor.kind !== "products" || prodPick) { if (prodPick) setProdResults([]); return; }
    const q = toLatinDigits(prodQuery.trim());
    if (!q) { setProdResults([]); return; }
    let alive = true;
    const t = setTimeout(() => {
      void (async () => {
        try {
          const res = await api.listProducts({ search: q, page: 1, page_size: 8, active: "1" });
          if (alive) setProdResults((res.items ?? []).map((p) => ({ id: p.id, name: p.name, barcode: p.barcode, sku: p.sku })));
        } catch { if (alive) setProdResults([]); }
      })();
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [addFor, prodPick, prodQuery]);

  async function saveQty() {
    if (!editItem || busyId) return;
    const qty = Math.max(1, Math.floor(Number(toLatinDigits(editQty)) || 0));
    if (qty === editItem.item.qty_ordered) { setEditItem(null); return; }
    setBusyId(editItem.item.id);
    setActionError(null);
    try {
      await api.updatePurchaseOrderItem(editItem.orderId, editItem.item.id, { qty_ordered: qty });
      feedback.toast({ message: "تم تحديث الكمية", tone: "success" });
      setEditItem(null);
      await refreshOne(editItem.orderId);
    } catch (e) {
      const view = await handleError(e);
      if (view.message) setActionError(view.message);
    } finally {
      setBusyId(null);
    }
  }

  async function removeItem(orderId: number, itemId: number) {
    if (busyId) return;
    const ok = await feedback.confirm({
      title: "حذف الصنف",
      message: "هل تريد حذف هذا الصنف من أمر الشراء؟",
      confirmLabel: "حذف",
      cancelLabel: "إلغاء",
      tone: "danger",
    });
    if (!ok) return;
    setBusyId(itemId);
    setActionError(null);
    try {
      await api.deletePurchaseOrderItem(orderId, itemId);
      feedback.toast({ message: "تم حذف الصنف", tone: "success" });
      await refreshOne(orderId);
    } catch (e) {
      const view = await handleError(e);
      if (view.message) setActionError(view.message);
    } finally {
      setBusyId(null);
    }
  }

  async function cancelOrder(order: PurchaseOrderRow) {
    if (busyId) return;
    const ok = await feedback.confirm({
      title: "إلغاء أمر الشراء؟",
      message: `سيتم إلغاء الأمر #${order.number}. لا يمكن التراجع.`,
      confirmLabel: "تأكيد الإلغاء",
      cancelLabel: "رجوع",
      tone: "danger",
    });
    if (!ok) return;
    setBusyId(order.id);
    setActionError(null);
    try {
      await api.cancelPurchaseOrder(order.id);
      feedback.toast({ message: "تم إلغاء الأمر", tone: "success" });
      await refreshOne(order.id);
    } catch (e) {
      const view = await handleError(e);
      if (view.message) setActionError(view.message);
    } finally {
      setBusyId(null);
    }
  }

  async function submitAddProduct() {
    if (!addFor || !prodPick || busyId) return;
    const qty = Math.max(1, Math.floor(Number(toLatinDigits(addQty)) || 1));
    setBusyId(addFor.id);
    setActionError(null);
    try {
      await api.addPurchaseOrderItems(addFor.id, { items: [{ product_id: prodPick.id, qty_ordered: qty }] });
      feedback.toast({ message: "تمت إضافة الصنف", tone: "success" });
      const orderId = addFor.id;
      setAddFor(null);
      setProdPick(null);
      setProdQuery("");
      setAddQty("1");
      await refreshOne(orderId);
    } catch (e) {
      const view = await handleError(e);
      if (view.message) setActionError(view.message);
    } finally {
      setBusyId(null);
    }
  }

  async function submitPhoneOrder() {
    if (phoneSaving) return;
    setPhoneError(null);
    if (!phoneSupplierId) { setPhoneError("اختر المورد"); return; }
    if (!phoneModelId) { setPhoneError("اختر الموديل"); return; }
    const qty = Math.max(1, Math.floor(Number(toLatinDigits(phoneQty)) || 0));
    if (qty < 1) { setPhoneError("الكمية غير صحيحة"); return; }
    setPhoneSaving(true);
    try {
      await api.createPurchaseOrder(buildPhoneOrderCreateBody({
        supplier_id: phoneSupplierId,
        device_model_id: phoneModelId,
        description: phoneModelLabel || "هاتف",
        qty_ordered: qty,
      }));
      feedback.toast({ message: "تم إنشاء أمر شراء الهواتف", tone: "success" });
      setPhoneOpen(false);
      setPhoneSupplierId(null);
      setPhoneModelId(null);
      setPhoneModelLabel("");
      setPhoneQty("1");
      list.refresh();
    } catch (e) {
      const view = await handleError(e);
      if (view.message) setPhoneError(view.message);
    } finally {
      setPhoneSaving(false);
    }
  }

  const phoneSuppliers = useMemo(
    () => suppliers.filter((s) => (s.categories ?? "").split(",").map((x) => x.trim()).includes("phones")),
    [suppliers],
  );

  const activeTags: Array<{ key: string; label: string }> = [];
  if (status) activeTags.push({ key: "status", label: STATUS_OPTIONS.find((x) => x.key === status)?.label ?? status });

  const header = (
    <View style={styles.header}>
      <View style={styles.searchRow}>
        <View style={{ flex: 1 }}>
          <SearchBar value={search} onChangeText={setSearch} placeholder="بحث برقم الأمر أو المورد..." />
        </View>
        {canManage ? (
          <Pressable
            onPress={() => { setPhoneError(null); setPhoneOpen(true); void ensureSuppliers(); }}
            accessibilityRole="button"
            accessibilityLabel="طلب هواتف جديد"
            style={styles.newBtn}
          >
            <Icon name="plus" size={18} color={colors.brandDark} />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.chipsWrap}>
        {STATUS_OPTIONS.map((opt) => (
          <Pressable
            key={opt.key || "all"}
            onPress={() => setStatus(opt.key)}
            style={[styles.chip, status === opt.key ? styles.chipOn : null]}
            accessibilityRole="button"
            accessibilityState={{ selected: status === opt.key }}
          >
            <AppText style={[styles.chipText, status === opt.key ? styles.chipTextOn : null]}>{opt.label}</AppText>
          </Pressable>
        ))}
      </View>
      {activeTags.length > 0 ? <ActiveTags items={activeTags} onRemove={(key) => { if (key === "status") setStatus(""); }} /> : null}
      <ListCount text={`${list.total} أمر شراء`} />
      {actionError ? <ErrorBanner message={actionError} onPress={() => setActionError(null)} /> : null}
    </View>
  );

  return (
    <View style={styles.root}>
      {list.initialLoading ? <LoadingState variant="list" /> : null}
      {!list.initialLoading && list.error && list.items.length === 0 ? (
        <ErrorBanner message={list.error} onPress={() => void list.refresh()} />
      ) : null}
      {!list.initialLoading ? (
        <FlatList
          data={list.items}
          keyExtractor={(item) => String(item.id)}
          ListHeaderComponent={header}
          ListEmptyComponent={<EmptyState message={search.trim() || status ? "لا توجد نتائج مطابقة" : "لا توجد أوامر شراء"} />}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={() => void list.refresh()} />}
          onEndReached={list.loadMore}
          onEndReachedThreshold={0.4}
          contentContainerStyle={{ paddingBottom: contentBottomPadding({ bottomInset: insets.bottom, fabHeight: FAB_OVERHANG }) }}
          style={list.revalidating ? styles.dimmed : undefined}
          renderItem={({ item }) => {
            const isOpen = expanded.has(item.id);
            const detail = details[item.id];
            const rowItems = detail?.items ?? [];
            return (
              <View style={styles.card}>
                <Pressable onPress={() => void toggleExpand(item.id)} accessibilityRole="button" style={styles.cardHead}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <AppText style={styles.title} numberOfLines={1}>#{item.number} — {item.supplier_name}</AppText>
                    <AppText style={styles.meta} numberOfLines={1}>
                      {purchaseOrderKindLabel(item.kind)} · {item.item_count} صنف · {item.created_at.slice(0, 10)}
                    </AppText>
                  </View>
                  <StatusChip tone={poStatusTone(item.status)} label={poStatusLabel(item.status)} />
                  <Icon name="chevron-down" size={18} color={colors.muted} />
                </Pressable>

                {isOpen ? (
                  <View style={styles.detailBox}>
                    {rowItems.length === 0 && !detail ? <AppText style={styles.meta}>جارٍ التحميل...</AppText> : null}
                    {(item.status === "open" || item.status === "converted") && rowItems.length > 0 ? (() => {
                      const counts = poLineStatusCounts(rowItems);
                      const allParts: Array<{ key: PoLineStatus; count: number; tone: "available" | "low" | "out" | "in_progress"; label: string }> = [
                        { key: "done", count: counts.done, tone: poLineStatusTone("done", item.status), label: poLineStatusLabel("done", item.status) },
                        { key: "partial", count: counts.partial, tone: poLineStatusTone("partial", item.status), label: poLineStatusLabel("partial", item.status) },
                        { key: "none", count: counts.none, tone: poLineStatusTone("none", item.status), label: poLineStatusLabel("none", item.status) },
                      ];
                      const parts = allParts.filter((p) => p.count > 0);
                      if (parts.length === 0) return null;
                      return (
                        <View style={styles.lineSummaryRow}>
                          {parts.map((p) => (
                            <View key={p.key} style={styles.lineSummaryPart}>
                              <AppText style={[styles.lineSummaryCount, { color: statusColors[p.tone].fg }]}>{p.count}</AppText>
                              <AppText style={[styles.lineSummaryLabel, { color: statusColors[p.tone].fg }]}>{p.label}</AppText>
                            </View>
                          ))}
                        </View>
                      );
                    })() : null}
                    {rowItems.map((it) => {
                      const name = it.product_name ?? [it.device_brand_name, it.device_model_name].filter(Boolean).join(" ") ?? it.description ?? "صنف";
                      const lineStatus = poLineStatus(it.qty_ordered, it.qty_received);
                      return (
                        <View key={it.id} style={styles.itemRow}>
                          <View style={styles.itemTextBlock}>
                            <AppText style={styles.itemName} numberOfLines={2}>{name}</AppText>
                            <AppText style={styles.meta}>
                              {"مطلوب: "}{it.qty_ordered}
                              {" · مستلم: "}{it.qty_received}
                              {" · متبقي: "}
                              <AppText style={it.qty_remaining > 0 ? styles.remainingValue : styles.remainingDone}>
                                {it.qty_remaining}
                              </AppText>
                            </AppText>
                          </View>
                          {canManage && item.status === "open" ? (
                            <View style={styles.itemActions}>
                              <Pressable onPress={() => { setEditItem({ orderId: item.id, item: it }); setEditQty(String(it.qty_ordered)); }} accessibilityRole="button" accessibilityLabel={`تعديل كمية ${name}`} style={styles.smallBtn}>
                                <Icon name="pencil" size={15} color={colors.navy} />
                              </Pressable>
                              <Pressable onPress={() => void removeItem(item.id, it.id)} accessibilityRole="button" accessibilityLabel={`حذف ${name}`} style={styles.smallBtn} disabled={busyId === it.id || Number(it.qty_received) > 0}>
                                <Icon name="trash-2" size={15} color={Number(it.qty_received) > 0 ? colors.gray : colors.red} />
                              </Pressable>
                            </View>
                          ) : null}
                          <View style={styles.statusCol}>
                            <StatusChip
                              tone={poLineStatusTone(lineStatus, item.status)}
                              label={poLineStatusLabel(lineStatus, item.status)}
                              style={styles.statusChipFixed}
                            />
                          </View>
                        </View>
                      );
                    })}
                    {item.status === "open" && (canManage || canReceive) ? (
                      <View style={{ gap: spacing.sm, marginTop: spacing.sm }}>
                        {canReceive && onReceive ? (
                          <Button label="استلام" tone="primary" icon="download" onPress={() => onReceive(item.id)} />
                        ) : null}
                        {canManage ? (
                          <View style={styles.actionsRow}>
                            <View style={{ flex: 1 }}>
                              <Button
                                label="إضافة صنف"
                                tone="secondary"
                                icon="plus"
                                onPress={() => {
                                  if (item.kind === "phones") {
                                    setAddFor(detail ?? item);
                                    setProdPick(null);
                                    setProdQuery("");
                                    setAddQty("1");
                                    void ensureSuppliers();
                                  } else {
                                    setAddFor(detail ?? item);
                                    setProdPick(null);
                                    setProdQuery("");
                                    setAddQty("1");
                                  }
                                }}
                              />
                            </View>
                            <View style={{ flex: 1 }}>
                              <Button label="إلغاء الأمر" tone="destructive" icon="x" onPress={() => void cancelOrder(item)} disabled={busyId === item.id} />
                            </View>
                          </View>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          }}
        />
      ) : null}

      {/* edit qty */}
      <BottomSheet visible={!!editItem} onClose={() => { if (!busyId) setEditItem(null); }} title="تعديل الكمية">
        {editItem ? (
          <View style={{ gap: spacing.md }}>
            <AppText style={styles.meta}>الكمية الحالية: {editItem.item.qty_ordered} — المستلم: {editItem.item.qty_received}</AppText>
            <Field label="الكمية المطلوبة" value={editQty} onChangeText={setEditQty} keyboardType="numeric" />
            <Button label={busyId ? "جارٍ الحفظ..." : "حفظ"} tone="primary" onPress={() => void saveQty()} disabled={!!busyId} loading={!!busyId} />
          </View>
        ) : null}
      </BottomSheet>

      {/* add product item */}
      <BottomSheet visible={!!addFor && addFor.kind === "products"} onClose={() => { if (!busyId) { setAddFor(null); setProdPick(null); setProdQuery(""); } }} title="إضافة صنف للأمر">
        {addFor ? (
          <View style={{ gap: spacing.md }}>
            {prodPick ? (
              <View style={styles.selectedProductRow}>
                <AppText style={styles.selectedProductName} numberOfLines={1}>{prodPick.name}</AppText>
                <Pressable onPress={() => { setProdPick(null); setProdQuery(""); }} accessibilityRole="button"><AppText style={styles.changeLink}>تغيير</AppText></Pressable>
              </View>
            ) : (
              <View style={{ gap: spacing.sm }}>
                <SearchBar value={prodQuery} onChangeText={setProdQuery} placeholder="ابحث عن منتج" />
                {prodResults.map((p) => (
                  <Pressable key={p.id} onPress={() => { setProdPick(p); setProdResults([]); }} style={styles.pickRow} accessibilityRole="button">
                    <AppText style={styles.pickName} numberOfLines={1}>{p.name}</AppText>
                    <AppText style={styles.meta} numberOfLines={1}>{p.barcode || p.sku || ""}</AppText>
                  </Pressable>
                ))}
              </View>
            )}
            <Field label="الكمية" value={addQty} onChangeText={setAddQty} keyboardType="numeric" />
            <Button label={busyId ? "جارٍ الإضافة..." : "إضافة"} tone="primary" onPress={() => void submitAddProduct()} disabled={!prodPick || !!busyId} loading={!!busyId} />
          </View>
        ) : null}
      </BottomSheet>

      {/* add phone model item */}
      <BottomSheet visible={!!addFor && addFor.kind === "phones"} onClose={() => { if (!busyId) { setAddFor(null); setPhoneModelId(null); setPhoneModelLabel(""); setPhoneQty("1"); } }} title="إضافة موديل للأمر">
        {addFor ? (
          <View style={{ gap: spacing.md }}>
            <DeviceModelPicker
              label="الموديل"
              placeholder="ابحث عن الموديل"
              value={phoneModelLabel}
              selectedLabel={phoneModelId ? phoneModelLabel : null}
              onChangeText={(text) => { setPhoneModelLabel(text); setPhoneModelId(null); }}
              onPick={(item) => { setPhoneModelLabel(item.label); setPhoneModelId(item.model_id); }}
            />
            <Field label="الكمية" value={phoneQty} onChangeText={setPhoneQty} keyboardType="numeric" />
            <Button
              label={busyId ? "جارٍ الإضافة..." : "إضافة"}
              tone="primary"
              disabled={!phoneModelId || !!busyId}
              loading={!!busyId}
              onPress={async () => {
                if (!addFor || !phoneModelId || busyId) return;
                const qty = Math.max(1, Math.floor(Number(toLatinDigits(phoneQty)) || 1));
                setBusyId(addFor.id);
                setActionError(null);
                try {
                  await api.addPurchaseOrderItems(addFor.id, { items: [{ device_model_id: phoneModelId, description: phoneModelLabel || "هاتف", qty_ordered: qty }] });
                  feedback.toast({ message: "تمت إضافة الموديل", tone: "success" });
                  const orderId = addFor.id;
                  setAddFor(null);
                  setPhoneModelId(null);
                  setPhoneModelLabel("");
                  setPhoneQty("1");
                  await refreshOne(orderId);
                } catch (e) {
                  const view = await handleError(e);
                  if (view.message) setActionError(view.message);
                } finally { setBusyId(null); }
              }}
            />
          </View>
        ) : null}
      </BottomSheet>

      {/* new phone order */}
      <BottomSheet visible={phoneOpen} onClose={() => { if (!phoneSaving) setPhoneOpen(false); }} title="طلب هواتف جديد">
        <View style={{ gap: spacing.md }}>
          {phoneError ? <ErrorBanner message={phoneError} onPress={() => setPhoneError(null)} /> : null}
          <AppText style={styles.fieldLabel}>المورد (هواتف)</AppText>
          <ScrollViewChips
            options={phoneSuppliers}
            selectedId={phoneSupplierId}
            onSelect={setPhoneSupplierId}
            emptyLabel="لا يوجد موردين هواتف"
          />
          <AppText style={styles.fieldLabel}>الموديل</AppText>
          <DeviceModelPicker
            label="الموديل"
            placeholder="ابحث عن الموديل"
            value={phoneModelLabel}
            selectedLabel={phoneModelId ? phoneModelLabel : null}
            onChangeText={(text) => { setPhoneModelLabel(text); setPhoneModelId(null); }}
            onPick={(item) => { setPhoneModelLabel(item.label); setPhoneModelId(item.model_id); }}
          />
          <Field label="الكمية" value={phoneQty} onChangeText={setPhoneQty} keyboardType="numeric" />
          <Button label={phoneSaving ? "جارٍ الحفظ..." : "حفظ أمر الشراء"} tone="primary" onPress={() => void submitPhoneOrder()} disabled={phoneSaving} loading={phoneSaving} />
        </View>
      </BottomSheet>
    </View>
  );
}

function ScrollViewChips({ options, selectedId, onSelect, emptyLabel }: { options: SupplierOption[]; selectedId: number | null; onSelect: (id: number) => void; emptyLabel: string }) {
  if (options.length === 0) return <AppText style={styles.meta}>{emptyLabel}</AppText>;
  return (
    <View style={styles.chipsWrap}>
      {options.map((s) => {
        const on = s.id === selectedId;
        return (
          <Pressable key={s.id} onPress={() => onSelect(s.id)} style={[styles.supplierChip, on ? styles.supplierChipOn : null]} accessibilityRole="button" accessibilityState={{ selected: on }}>
            <AppText style={[styles.supplierChipText, on ? styles.supplierChipTextOn : null]} numberOfLines={1}>{s.name}</AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  header: { paddingHorizontal: layout.screenPaddingHorizontal, paddingTop: spacing.sm, paddingBottom: spacing.sm, gap: spacing.sm },
  searchRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  newBtn: { width: 44, height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  chip: { minHeight: 36, paddingHorizontal: 12, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  chipOn: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  chipText: { color: colors.muted, ...typeScale.secondary },
  chipTextOn: { color: colors.brandDark, fontWeight: "700" },
  dimmed: { opacity: 0.6 },
  card: { marginHorizontal: layout.screenPaddingHorizontal, marginBottom: spacing.sm, borderRadius: 16, borderWidth: 1, borderColor: colors.lineSoft, backgroundColor: colors.white, overflow: "hidden" },
  cardHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.md },
  title: { color: colors.text, ...typeScale.label, fontWeight: "800" },
  meta: { color: colors.muted, ...typeScale.secondary },
  detailBox: { borderTopWidth: 1, borderTopColor: colors.lineSoft, padding: spacing.md, gap: spacing.sm },
  lineSummaryRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: spacing.sm, paddingBottom: spacing.xs },
  lineSummaryPart: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  lineSummaryCount: { ...typeScale.label, fontWeight: "800" },
  lineSummaryLabel: { ...typeScale.secondary, fontWeight: "700" },
  itemRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  itemTextBlock: { flex: 1, gap: 4 },
  itemName: { color: colors.text, ...typeScale.body, flexShrink: 1 },
  statusCol: { minWidth: 72, alignItems: "center", justifyContent: "center" },
  statusChipFixed: { minWidth: 72, alignSelf: "center" },
  remainingValue: { color: colors.red, fontWeight: "800" },
  remainingDone: { color: colors.gray, fontWeight: "500" },
  itemActions: { flexDirection: "row", gap: 6 },
  smallBtn: { width: 36, height: 36, borderRadius: 10, borderWidth: 1, borderColor: colors.line, alignItems: "center", justifyContent: "center", backgroundColor: colors.white },
  actionsRow: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.sm },
  selectedProductRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  selectedProductName: { flex: 1, color: colors.text, ...typeScale.body, fontWeight: "700" },
  changeLink: { color: colors.brand, ...typeScale.label },
  pickRow: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  pickName: { color: colors.text, ...typeScale.body },
  fieldLabel: { color: colors.text, ...typeScale.label },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  supplierChip: { minHeight: 36, paddingHorizontal: 12, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, justifyContent: "center" },
  supplierChipOn: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  supplierChipText: { color: colors.muted, ...typeScale.secondary },
  supplierChipTextOn: { color: colors.brandDark, fontWeight: "700" },
});
