import { computeInvoiceTotals, formatEGP } from "@cashier/shared";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import {
  AppBar,
  AppText,
  BottomSheet,
  Button,
  Card,
  ErrorBanner,
  Field,
  LoadingState,
  Screen,
  SectionHeader,
  StatusChip,
} from "../components/ui";
import { Icon } from "../components/Icon";
import {
  api,
  ApiError,
  type PurchaseAttachment,
  type PurchaseDetail,
  type PurchaseListItem,
  type IndividualPurchaseListItem,
  type IndividualPurchaseDetail,
  type PurchaseReturnable,
} from "../lib/api";
import { useAuth } from "../state/AuthProvider";
import { usePermissions } from "../state/PermissionsProvider";
import { colors, radii, spacing, typeScale } from "../theme";
import {
  maskNationalId,
  mergePurchaseDetail,
  moneyOrDash,
  paymentStatusLabel,
  paymentStatusTone,
  purchaseKindLabel,
  purchasePartyLabel,
  purchaseStatusLabel,
  purchaseStatusTone,
} from "./logic";
import {
  buildPurchaseEditPatch,
  buildPurchaseReturnBody,
  makeIdempotencyKey,
  returnableLineLabel,
  returnableUnavailableReason,
  validateAttachmentDeleteReason,
} from "./purchaseForm";
import { normalizeSupplierListResponse, type SupplierListRow } from "../suppliers/logic";
import { useFeedback } from "../ui/FeedbackProvider";
import { invalidateCache } from "../lib/memoryCache";

type AnyRow = PurchaseListItem | IndividualPurchaseListItem;

function Line({
  label,
  value,
  tone,
  last = false,
}: {
  label: string;
  value: string;
  tone?: "debt";
  last?: boolean;
}) {
  return (
    <View style={[styles.row, last ? styles.rowLast : null]}>
      <AppText style={styles.rowLabel}>{label}</AppText>
      <AppText style={[styles.rowValue, tone === "debt" ? styles.debt : null]} numberOfLines={2}>
        {value}
      </AppText>
    </View>
  );
}

export function PurchaseDetails({
  id,
  initialRow,
  onBack,
  individual = false,
}: {
  id: number;
  initialRow?: AnyRow | null;
  onBack: () => void;
  individual?: boolean;
}) {
  const { handleError } = useAuth();
  const { can } = usePermissions();
  const [detail, setDetail] = useState<PurchaseDetail | IndividualPurchaseDetail | null>(null);
  const [moneyRow, setMoneyRow] = useState<AnyRow | null>(initialRow ?? null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);

  // edit
  const [editOpen, setEditOpen] = useState(false);
  const [editSupplierId, setEditSupplierId] = useState<number | null>(null);
  const [editSupplierName, setEditSupplierName] = useState<string>("");
  const [editNotes, setEditNotes] = useState("");
  const [editReason, setEditReason] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [suppliers, setSuppliers] = useState<SupplierListRow[]>([]);
  const [suppliersLoaded, setSuppliersLoaded] = useState(false);

  // return
  const [returnOpen, setReturnOpen] = useState(false);
  const [returnable, setReturnable] = useState<PurchaseReturnable | null>(null);
  const [returnLoading, setReturnLoading] = useState(false);
  const [returnError, setReturnError] = useState<string | null>(null);
  const [returnQtys, setReturnQtys] = useState<Record<number, number>>({});
  const [returnReason, setReturnReason] = useState("");
  const [returnDate, setReturnDate] = useState(() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  });
  const [returnSaving, setReturnSaving] = useState(false);
  const [returnRequestId, setReturnRequestId] = useState(() => makeIdempotencyKey());

  // attachments
  const [attachments, setAttachments] = useState<PurchaseAttachment[]>([]);
  const [attachmentsLoading, setAttachmentsLoading] = useState(false);
  const [attachmentsError, setAttachmentsError] = useState<string | null>(null);
  const [attachBusy, setAttachBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<PurchaseAttachment | null>(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const canEdit = can("action.purchase.edit");
  const { confirm: confirmDialog, toast } = useFeedback();
  const canReturn = can("action.purchase.return");
  const canAttachment = can("action.purchase.attachment");

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const loadMoneyRow = useCallback(async (invoiceNumber: number) => {
    if (moneyRow && moneyRow.id === id) return moneyRow;
    try {
      const res = await api.listPurchases({ search: String(invoiceNumber), page: 1, page_size: 5 });
      const found = res.items.find((item) => item.id === id) ?? null;
      if (alive.current) setMoneyRow(found);
      return found;
    } catch {
      return null;
    }
  }, [id, moneyRow]);

  const loadAttachments = useCallback(async () => {
    setAttachmentsLoading(true);
    setAttachmentsError(null);
    try {
      const rows = await api.listPurchaseAttachments(id);
      if (!alive.current) return;
      setAttachments(Array.isArray(rows) ? rows : []);
    } catch (e) {
      if (!alive.current) return;
      const err = e as ApiError | null;
      if (err?.code === "FORBIDDEN") setAttachmentsError("ليس لديك صلاحية المرفقات");
      else setAttachmentsError(err?.messageAr ?? "تعذّر تحميل المرفقات.");
    } finally {
      if (alive.current) setAttachmentsLoading(false);
    }
  }, [id]);

  const load = useCallback(async () => {
    try {
      const canViewSensitive = can("tab.purchases.individual");
      if (individual && canViewSensitive) {
        const result = await api.getIndividualPurchase(id);
        if (!alive.current) return;
        setDetail(result);
        setError(null);
        if (!moneyRow || moneyRow.id !== id) {
          await loadMoneyRow(result.number);
        }
      } else {
        const result = await api.getPurchase(id);
        if (!alive.current) return;
        setDetail(result);
        setError(null);
        if (!moneyRow || moneyRow.id !== id) {
          await loadMoneyRow(result.number);
        }
      }
      await loadAttachments();
    } catch (apiError) {
      const view = await handleError(apiError);
      if (!alive.current) return;
      if (view.action === "pairing" || view.action === "reenterKey" || view.action === "clearSession") return;
      setError(view.message);
    }
  }, [can, handleError, id, individual, loadAttachments, loadMoneyRow, moneyRow]);

  useEffect(() => {
    void load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    if (alive.current) setRefreshing(false);
  }, [load]);

  const openEdit = useCallback(async () => {
    if (!detail) return;
    setEditSupplierId(detail.supplier_id ?? null);
    setEditSupplierName(detail.supplier_name ?? "");
    setEditNotes(detail.notes ?? "");
    setEditReason("");
    setEditError(null);
    setEditOpen(true);
    if (!suppliersLoaded && !individual) {
      try {
        const raw = await api.listSuppliers({ status: "active" });
        if (!alive.current) return;
        setSuppliers(normalizeSupplierListResponse(raw));
      } catch {
        if (!alive.current) return;
        setSuppliers([]);
      } finally {
        if (alive.current) setSuppliersLoaded(true);
      }
    }
  }, [detail, individual, suppliersLoaded]);

  const submitEdit = useCallback(async () => {
    if (!detail || editSaving) return;
    const built = buildPurchaseEditPatch({
      isIndividual: individual || Boolean(detail.is_individual),
      originalSupplierId: detail.supplier_id ?? null,
      originalNotes: detail.notes ?? null,
      supplierId: editSupplierId,
      notes: editNotes,
      reason: editReason,
    });
    if (!built.ok) {
      setEditError(built.error);
      return;
    }
    setEditSaving(true);
    setEditError(null);
    try {
      await api.updatePurchase(id, built.body);
      if (!alive.current) return;
      invalidateCache("purchases");
      invalidateCache("products");
      invalidateCache("phones");
      invalidateCache("suppliers");
      setEditOpen(false);
      await load();
    } catch (e) {
      if (!alive.current) return;
      const err = e as ApiError | null;
      if (err?.code === "FORBIDDEN") setEditError("ليس لديك صلاحية تعديل الفاتورة");
      else setEditError(err?.messageAr ?? "تعذّر تعديل الفاتورة.");
    } finally {
      if (alive.current) setEditSaving(false);
    }
  }, [detail, editNotes, editReason, editSaving, editSupplierId, id, individual, load]);

  const openReturn = useCallback(async () => {
    setReturnOpen(true);
    setReturnLoading(true);
    setReturnError(null);
    setReturnQtys({});
    setReturnReason("");
    {
      const d = new Date();
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      setReturnDate(`${y}-${m}-${day}`);
    }
    setReturnRequestId(makeIdempotencyKey());
    try {
      const data = await api.getPurchaseReturnable(id);
      if (!alive.current) return;
      setReturnable(data);
    } catch (e) {
      if (!alive.current) return;
      const err = e as ApiError | null;
      if (err?.code === "FORBIDDEN") setReturnError("ليس لديك صلاحية المرتجع");
      else setReturnError(err?.messageAr ?? "تعذّر تحميل أصناف المرتجع.");
      setReturnable(null);
    } finally {
      if (alive.current) setReturnLoading(false);
    }
  }, [id]);

  const returnPreview = useMemo(() => {
    if (!returnable) return 0;
    const lineTotals = returnable.items
      .filter((l) => (returnQtys[l.id] ?? 0) > 0)
      .map((l) => Math.max(0, Math.floor(returnQtys[l.id] ?? 0)) * l.unit_cost);
    // Preview only: uses shared computeInvoiceTotals with invoice.tax_rate_bp; server is source of truth.
    try {
      const totals = computeInvoiceTotals(lineTotals, 0, {
        enabled: (returnable.invoice.tax_rate_bp ?? 0) > 0,
        rateBp: returnable.invoice.tax_rate_bp ?? 0,
      });
      return totals.total;
    } catch {
      return 0;
    }
  }, [returnQtys, returnable]);

  const submitReturn = useCallback(async () => {
    if (!returnable || returnSaving) return;
    const built = buildPurchaseReturnBody({
      purchaseInvoiceId: id,
      returnDate,
      reason: returnReason,
      requestId: returnRequestId,
      lines: returnable.items,
      quantities: returnQtys,
    });
    if (!built.ok) {
      setReturnError(built.error);
      return;
    }
    setReturnSaving(true);
    setReturnError(null);
    try {
      await api.createPurchaseReturn(built.body);
      if (!alive.current) return;
      invalidateCache("purchases");
      invalidateCache("products");
      invalidateCache("phones");
      invalidateCache("suppliers");
      setReturnOpen(false);
      // refresh details and money row
      setMoneyRow(null);
      await load();
    } catch (e) {
      if (!alive.current) return;
      const err = e as ApiError | null;
      if (err?.code === "FORBIDDEN") setReturnError("ليس لديك صلاحية المرتجع");
      else setReturnError(err?.messageAr ?? "تعذّر حفظ المرتجع.");
    } finally {
      if (alive.current) setReturnSaving(false);
    }
  }, [id, load, returnDate, returnQtys, returnReason, returnRequestId, returnSaving, returnable]);

  const confirmReturn = useCallback(async () => {
    if (!returnable || returnSaving) return;
    const built = buildPurchaseReturnBody({
      purchaseInvoiceId: id,
      returnDate,
      reason: returnReason,
      requestId: returnRequestId,
      lines: returnable.items,
      quantities: returnQtys,
    });
    if (!built.ok) {
      setReturnError(built.error);
      return;
    }
    const ok = await confirmDialog({
      title: "تأكيد المرتجع",
      message: "هيتم تسجيل المرتجع للمورد. المبلغ هيتخصم من الباقي على المحل أولًا، وأي زيادة نقدية هتدخل درج المحل. متأكد؟",
      confirmLabel: "تسجيل المرتجع",
      cancelLabel: "إلغاء",
      tone: "danger",
    });
    if (ok) await submitReturn();
  }, [confirmDialog, id, returnDate, returnQtys, returnReason, returnRequestId, returnSaving, returnable, submitReturn]);

  const pickAndUploadAttachment = useCallback(async () => {
    if (attachBusy) return;
    setAttachmentsError(null);
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      setAttachmentsError("لازم إذن الوصول للصور.");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: false,
      quality: 0.9,
    });
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    const mime = (asset.mimeType ?? "image/jpeg").toLowerCase();
    if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) {
      setAttachmentsError("المرفق لازم يكون صورة JPG أو PNG أو WebP.");
      return;
    }
    if (typeof asset.fileSize === "number" && asset.fileSize > 10 * 1024 * 1024) {
      setAttachmentsError("حجم الصورة أكبر من 10 ميجابايت.");
      return;
    }
    const name = asset.fileName || `attachment.${mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg"}`;
    setAttachBusy(true);
    try {
      await api.uploadPurchaseAttachment(id, { uri: asset.uri, name, type: mime });
      await loadAttachments();
    } catch (e) {
      const err = e as ApiError | null;
      if (err?.code === "FORBIDDEN") setAttachmentsError("ليس لديك صلاحية المرفقات");
      else setAttachmentsError(err?.messageAr ?? "تعذّر رفع المرفق.");
    } finally {
      if (alive.current) setAttachBusy(false);
    }
  }, [attachBusy, id, loadAttachments]);

  const submitDeleteAttachment = useCallback(async () => {
    if (!deleteTarget) return;
    const msg = validateAttachmentDeleteReason(deleteReason);
    if (msg) { setDeleteError(msg); return; }
    setAttachBusy(true);
    setDeleteError(null);
    try {
      await api.deletePurchaseAttachment(id, deleteTarget.id, deleteReason.trim());
      if (!alive.current) return;
      setDeleteTarget(null);
      setDeleteReason("");
      await loadAttachments();
    } catch (e) {
      if (!alive.current) return;
      const err = e as ApiError | null;
      if (err?.code === "FORBIDDEN") setDeleteError("ليس لديك صلاحية حذف المرفق");
      else setDeleteError(err?.messageAr ?? "تعذّر حذف المرفق.");
    } finally {
      if (alive.current) setAttachBusy(false);
    }
  }, [deleteReason, deleteTarget, id, loadAttachments]);

  if (!detail) {
    return (
      <Screen header={<AppBar title="فاتورة الشراء" onBack={onBack} />}>
        {error ? <ErrorBanner message={error} /> : <LoadingState variant="details" />}
      </Screen>
    );
  }

  const merged = mergePurchaseDetail(detail, moneyRow && moneyRow.id === detail.id ? (moneyRow as PurchaseListItem) : null);
  const isVoid = detail.status === "void";
  const canEditThis = canEdit && !isVoid && detail.status === "posted";
  const canReturnThis = canReturn && !isVoid && detail.status === "posted";
  const items = detail.items ?? [];
  const tax = typeof detail.tax === "number" ? detail.tax : 0;
  const seller = individual && "seller" in detail ? detail.seller : null;
  const party = individual
    ? seller?.name
      ? `فرد · ${seller.name}`
      : purchasePartyLabel({ seller_name: (moneyRow as IndividualPurchaseListItem | null)?.seller_name, is_individual: true })
    : purchasePartyLabel({ supplier_name: detail.supplier_name, is_individual: detail.is_individual, seller_name: (detail as { seller_name?: string | null }).seller_name });

  const money = merged.money;
  const paymentStatus = money?.payment_status ?? null;

  return (
    <Screen
      header={
        <AppBar
          title={`فاتورة شراء #${detail.number}`}
          onBack={onBack}
          actions={
            <>
              {!isVoid && paymentStatus ? <StatusChip tone={paymentStatusTone(paymentStatus)} label={paymentStatusLabel(paymentStatus)} /> : null}
              <StatusChip tone={purchaseStatusTone(detail.status)} label={purchaseStatusLabel(detail.status)} />
            </>
          }
        />
      }
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} colors={[colors.brand]} />}
    >
      {error ? <ErrorBanner message={error} /> : null}

      <View style={styles.hero}>
        <View style={styles.heroTop}>
          <AppText style={styles.heroLabel}>الإجمالي</AppText>
          <AppText style={styles.heroDate}>{detail.invoice_date ?? ""}</AppText>
        </View>
        <AppText style={[styles.heroTotal, isVoid ? styles.voided : null]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65}>
          {moneyOrDash(detail.total)}
        </AppText>
        <View style={styles.heroBottom}>
          <View style={styles.heroParty}>
            <AppText style={styles.heroPartyName} numberOfLines={1}>{party}</AppText>
            <AppText style={styles.heroMeta} numberOfLines={1}>{purchaseKindLabel(detail.kind)}</AppText>
          </View>
          {money?.remaining !== null && money?.remaining !== undefined && money.remaining > 0 && !isVoid ? (
            <View style={styles.heroRemaining}>
              <AppText style={styles.heroRemainingLabel}>الباقي على المحل</AppText>
              <AppText style={styles.heroRemainingValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                {formatEGP(money.remaining)}
              </AppText>
            </View>
          ) : null}
        </View>
      </View>

      {(canEditThis || canReturnThis) ? (
        <Card>
          <SectionHeader title="إجراءات" />
          <AppText style={styles.muted}>تعديل الفاتورة يغيّر المورد أو الملاحظات فقط. الكميات والأسعار لا تتغير.</AppText>
          <View style={styles.actionsRow}>
            {canEditThis ? <Button label="تعديل الفاتورة" tone="secondary" icon="pencil" onPress={() => void openEdit()} /> : null}
            {canReturnThis ? <Button label="مرتجع للمورد" tone="destructive" icon="rotate-ccw" onPress={() => void openReturn()} /> : null}
          </View>
        </Card>
      ) : null}

      <View style={styles.section}>
        <SectionHeader title="بيانات الفاتورة" />
        <Line label="التاريخ" value={detail.invoice_date ?? "—"} />
        <Line label={individual ? "البائع" : "المورد"} value={party} />
        {individual && seller ? <Line label="رقم التليفون" value={seller.phone ?? "—"} /> : null}
        {individual && seller ? <Line label="الرقم القومي" value={maskNationalId(seller.national_id) ?? "—"} /> : null}
        <Line label="الملاحظات" value={detail.notes?.trim() || "—"} last />
      </View>

      <View style={styles.section}>
        <SectionHeader title={`الأصناف (${items.length})`} />
        {items.length === 0 ? (
          <AppText style={styles.muted}>لا توجد أصناف</AppText>
        ) : (
          items.map((item, index) => {
            const name = item.product_name || [item.phone_brand, item.phone_model].filter(Boolean).join(" ") || "صنف";
            return (
              <View key={item.id} style={[styles.itemRow, index === items.length - 1 ? styles.rowLast : null]}>
                <View style={styles.itemBody}>
                  <AppText style={styles.itemName} numberOfLines={2}>{name}</AppText>
                  <AppText style={styles.itemMeta} numberOfLines={1}>
                    {item.qty} × {formatEGP(item.unit_cost)}
                    {item.imei ? ` · IMEI ${item.imei}` : ""}
                  </AppText>
                </View>
                <AppText style={styles.itemTotal}>{formatEGP(item.line_total)}</AppText>
              </View>
            );
          })
        )}
      </View>

      {money ? (
        <View style={styles.section}>
          <SectionHeader title="السداد" />
          <Line label="المدفوع" value={money.paid === null ? "—" : formatEGP(money.paid)} />
          <Line label="المرتجع" value={money.returned === null ? "—" : formatEGP(money.returned)} />
          <Line
            label="الباقي على المحل"
            value={money.remaining === null ? "—" : formatEGP(money.remaining)}
            tone={money.remaining !== null && money.remaining > 0 ? "debt" : undefined}
            last
          />
        </View>
      ) : null}

      {tax > 0 ? (
        <View style={styles.section}>
          <SectionHeader title="الضريبة" />
          <Line label="قبل الضريبة" value={moneyOrDash(detail.subtotal)} />
          <Line label="الضريبة" value={formatEGP(tax)} last />
        </View>
      ) : null}

      <Card>
        <SectionHeader title="المرفقات" />
        {attachmentsError ? <ErrorBanner message={attachmentsError} /> : null}
        {attachmentsLoading ? <LoadingState label="جارٍ تحميل المرفقات..." /> : null}
        {!attachmentsLoading && attachments.length === 0 ? <AppText style={styles.muted}>لا توجد مرفقات.</AppText> : null}
        {attachments.map((a) => (
          <View key={a.id} style={styles.attachmentRow}>
            <View style={styles.attachmentMain}>
              <Icon name="image" size={16} color={colors.muted} />
              <AppText style={styles.attachmentName} numberOfLines={1}>{a.original_name}</AppText>
            </View>
            {canAttachment ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`حذف المرفق ${a.original_name}`}
                style={styles.deleteIconBtn}
                onPress={() => { setDeleteTarget(a); setDeleteReason(""); setDeleteError(null); }}
              >
                <Icon name="trash-2" size={18} color={colors.red} />
              </Pressable>
            ) : null}
          </View>
        ))}
        {canAttachment ? (
          <Button label={attachBusy ? "جارٍ الرفع..." : "رفع صورة مرفق"} tone="secondary" icon="image" onPress={() => void pickAndUploadAttachment()} disabled={attachBusy} />
        ) : null}
        <AppText style={styles.muted}>الصور فقط، الحد 10 ميجابايت. معاينة المرفق المحمي خارج نطاق هذه المرحلة.</AppText>
      </Card>

      <BottomSheet visible={editOpen} onClose={() => { if (!editSaving) setEditOpen(false); }} title="تعديل الفاتورة">
        <AppText style={styles.sheetHint}>تعديل الفاتورة يغيّر المورد أو الملاحظات فقط. الكميات والأسعار لا تتغير.</AppText>
        {!individual ? (
          <View style={styles.block}>
            <AppText style={styles.fieldLabel}>المورد</AppText>
            <ScrollView style={styles.supplierList} nestedScrollEnabled keyboardShouldPersistTaps="handled">
              {suppliers.map((s) => {
                const selected = s.id === editSupplierId;
                return (
                  <Pressable key={s.id} style={[styles.pickRow, selected ? styles.pickRowActive : null]} onPress={() => { setEditSupplierId(s.id); setEditSupplierName(s.name); }} accessibilityRole="button" accessibilityLabel={s.name}>
                    <AppText style={styles.pickRowText}>{s.name}</AppText>
                    {selected ? <Icon name="check" size={16} color={colors.brand} /> : null}
                  </Pressable>
                );
              })}
              {suppliersLoaded && suppliers.length === 0 ? <AppText style={styles.muted}>لا يوجد موردون نشطون.</AppText> : null}
            </ScrollView>
            {editSupplierName ? <AppText style={styles.muted}>المحدد: {editSupplierName}</AppText> : null}
          </View>
        ) : null}
        <Field label="ملاحظات" value={editNotes} onChangeText={(v) => { setEditNotes(v); setEditError(null); }} multiline />
        <AppText style={styles.muted}>مسح الملاحظات غير مدعوم حاليًا. لو مسحتها لن يتم إرسال تغيير.</AppText>
        <Field label="سبب التعديل (مطلوب)" value={editReason} onChangeText={(v) => { setEditReason(v); setEditError(null); }} />
        {editError ? <ErrorBanner message={editError} /> : null}
        <View style={styles.sheetActions}>
          <Button label="إلغاء" tone="secondary" onPress={() => setEditOpen(false)} disabled={editSaving} />
          <Button label={editSaving ? "جارٍ الحفظ..." : "حفظ التعديل"} onPress={() => void submitEdit()} disabled={editSaving} />
        </View>
      </BottomSheet>

      <BottomSheet visible={returnOpen} onClose={() => { if (!returnSaving) setReturnOpen(false); }} title="مرتجع للمورد">
        {returnLoading ? <LoadingState label="جارٍ تحميل الأصناف..." /> : null}
        {returnError ? <ErrorBanner message={returnError} /> : null}
        {!returnLoading && returnable ? (
          <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <View style={styles.block}>
              <AppText style={styles.sheetHint}>اختار الكميات اللي هترجع للمورد. المبلغ هيتخصم من الباقي على المحل أولًا، وأي زيادة نقدية هتدخل درج المحل.</AppText>
              <Field label="تاريخ المرتجع (YYYY-MM-DD)" value={returnDate} onChangeText={(v) => { setReturnDate(v); setReturnError(null); }} placeholder="YYYY-MM-DD" />
              {returnable.items.map((line) => {
                const max = Math.max(0, Math.floor(line.returnable_qty));
                const qty = returnQtys[line.id] ?? 0;
                const disabled = max <= 0;
                const reason = returnableUnavailableReason(line);
                return (
                  <View key={line.id} style={[styles.returnLine, disabled ? styles.returnLineDisabled : null]}>
                    <View style={styles.returnLineBody}>
                      <AppText style={styles.itemName} numberOfLines={2}>{returnableLineLabel(line)}</AppText>
                      <AppText style={styles.itemMeta}>{line.qty} × {formatEGP(line.unit_cost)} · متاح للإرجاع: {max}</AppText>
                      {reason ? <AppText style={styles.muted}>{reason}</AppText> : null}
                    </View>
                    <View style={styles.qtyBox}>
                      <Pressable style={styles.qtyBtn} accessibilityRole="button" accessibilityLabel="نقصان" disabled={disabled || qty <= 0} onPress={() => setReturnQtys((c) => ({ ...c, [line.id]: Math.max(0, (c[line.id] ?? 0) - 1) }))}>
                        <Icon name="minus" size={16} color={colors.brandDark} />
                      </Pressable>
                      <AppText style={styles.qtyValue}>{qty}</AppText>
                      <Pressable style={styles.qtyBtn} accessibilityRole="button" accessibilityLabel="زيادة" disabled={disabled || qty >= max} onPress={() => setReturnQtys((c) => ({ ...c, [line.id]: Math.min(max, (c[line.id] ?? 0) + 1) }))}>
                        <Icon name="plus" size={16} color={colors.brandDark} />
                      </Pressable>
                    </View>
                  </View>
                );
              })}
              <Field label="سبب المرتجع (اختياري)" value={returnReason} onChangeText={(v) => { setReturnReason(v); setReturnError(null); }} multiline />
              <View style={styles.totalRow}>
                <AppText style={styles.totalLabel}>تقدير إجمالي المرتجع</AppText>
                <AppText style={styles.totalValueSm}>{formatEGP(returnPreview)}</AppText>
              </View>
              <AppText style={styles.muted}>التقدير للعرض فقط. التقسيم الفعلي (خصم من الدين ثم نقدًا لدرج المحل) يحسبه السيرفر.</AppText>
              <View style={styles.sheetActions}>
                <Button label="إلغاء" tone="secondary" onPress={() => setReturnOpen(false)} disabled={returnSaving} />
                <Button label={returnSaving ? "جارٍ الحفظ..." : "تسجيل المرتجع"} tone="destructive" onPress={confirmReturn} disabled={returnSaving} />
              </View>
            </View>
          </ScrollView>
        ) : null}
      </BottomSheet>

      <BottomSheet visible={!!deleteTarget} onClose={() => { if (!attachBusy) { setDeleteTarget(null); setDeleteError(null); } }} title="حذف المرفق">
        <AppText style={styles.sheetHint}>حذف المرفق يحتاج سبب (3 أحرف على الأقل).</AppText>
        <Field label="سبب الحذف" value={deleteReason} onChangeText={(v) => { setDeleteReason(v); setDeleteError(null); }} />
        {deleteError ? <ErrorBanner message={deleteError} /> : null}
        <View style={styles.sheetActions}>
          <Button label="إلغاء" tone="secondary" onPress={() => setDeleteTarget(null)} disabled={attachBusy} />
          <Button label={attachBusy ? "جارٍ الحذف..." : "حذف"} tone="destructive" onPress={() => void submitDeleteAttachment()} disabled={attachBusy} />
        </View>
      </BottomSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.lineSoft, borderRadius: 16, padding: spacing.lg, gap: spacing.sm },
  heroTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  heroLabel: { color: colors.muted, ...typeScale.label },
  heroDate: { color: colors.muted, ...typeScale.caption },
  heroTotal: { color: colors.navy, ...typeScale.header, fontSize: 28, lineHeight: 36 },
  voided: { color: colors.muted, textDecorationLine: "line-through" },
  heroBottom: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: spacing.md, borderTopWidth: 1, borderTopColor: colors.lineSoft, paddingTop: spacing.sm },
  heroParty: { flex: 1, gap: 2 },
  heroPartyName: { color: colors.text, ...typeScale.section },
  heroMeta: { color: colors.muted, ...typeScale.secondary },
  heroRemaining: { alignItems: "flex-end", gap: 2 },
  heroRemainingLabel: { color: colors.red, ...typeScale.caption },
  heroRemainingValue: { color: colors.red, ...typeScale.title },
  section: { gap: spacing.xs, backgroundColor: colors.white },
  row: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  rowLast: { borderBottomWidth: 0 },
  rowLabel: { color: colors.muted, ...typeScale.secondary },
  rowValue: { flexShrink: 1, color: colors.text, ...typeScale.label },
  debt: { color: colors.red },
  itemRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  itemBody: { flex: 1, gap: 2 },
  itemName: { color: colors.text, ...typeScale.label },
  itemMeta: { color: colors.muted, ...typeScale.secondary },
  itemTotal: { color: colors.navy, ...typeScale.label, fontWeight: "700" },
  muted: { color: colors.muted, ...typeScale.secondary, paddingVertical: spacing.xs },
  actionsRow: { flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" },
  block: { gap: spacing.sm },
  fieldLabel: { color: colors.text, ...typeScale.label },
  supplierList: { maxHeight: 220, borderWidth: 1, borderColor: colors.lineSoft, borderRadius: radii.card },
  pickRow: { minHeight: 44, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.lineSoft, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  pickRowActive: { backgroundColor: colors.brandSoft },
  pickRowText: { color: colors.text, ...typeScale.body, flex: 1 },
  sheetHint: { color: colors.muted, ...typeScale.secondary },
  sheetActions: { flexDirection: "row", gap: spacing.sm, justifyContent: "flex-start", marginTop: spacing.sm },
  attachmentRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  attachmentMain: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flex: 1 },
  attachmentName: { color: colors.text, ...typeScale.body, flex: 1 },
  deleteIconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  returnLine: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  returnLineDisabled: { opacity: 0.55 },
  returnLineBody: { flex: 1, gap: 2 },
  qtyBox: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  qtyBtn: { width: 44, height: 44, borderRadius: 10, backgroundColor: colors.brandSoft, alignItems: "center", justifyContent: "center" },
  qtyValue: { minWidth: 28, textAlign: "center", color: colors.text, ...typeScale.label },
  totalRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm, paddingTop: spacing.sm },
  totalLabel: { color: colors.text, ...typeScale.body, fontWeight: "700" },
  totalValueSm: { color: colors.navy, ...typeScale.section },
});
