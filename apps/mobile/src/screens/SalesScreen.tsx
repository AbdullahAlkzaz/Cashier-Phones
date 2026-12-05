import { CameraView, useCameraPermissions } from "expo-camera";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  Alert,
  FlatList,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  Vibration,
  View,
} from "react-native";
import { formatEGP } from "@cashier/shared";
import {
  api,
  getApiImageContext,
  type PhoneListItem,
  type ProductListItem,
  type SaleCreateResponse,
} from "../lib/api";
import { FORBIDDEN_SCREEN_MESSAGE } from "../lib/errors";
import { useNavigation } from "../navigation/NavigationProvider";
import { isTabletLayout, shouldAcceptBarcodeScan } from "../sales/barcode";
import { type CartItem } from "../sales/cart";
import { cartSaleKind, makeIdempotencyKey } from "../sales/checkout";
import { SaleCheckout } from "../sales/SaleCheckout";
import { useSalesCart } from "../sales/SalesCartContext";
import { useAuth } from "../state/AuthProvider";
import {
  AppText,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingState,
  ScreenHeader,
  Subtitle,
  Title,
  colors,
} from "../components/ui";
import { contentBottomPadding, elevation, layout, radii, spacing, typeScale } from "../theme";

type SearchKind = "all" | "products" | "phones";

interface ProductRow extends ProductListItem {
  rowKind: "product";
}
interface PhoneRow extends PhoneListItem {
  rowKind: "phone";
}
type CatalogRow = ProductRow | PhoneRow;

const BARCODE_TYPES = ["ean13", "ean8", "code128"] as const;

function useDebounced(value: string, ms: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

function phoneLabel(p: PhoneListItem): string {
  return [p.brand, p.model, p.storage, p.color].filter(Boolean).join(" ");
}

function isOutOfStock(row: CatalogRow): boolean {
  if (row.rowKind === "phone") return row.status !== "in_stock";
  return row.current_qty <= 0 || row.stock_status === "out";
}

export function SalesScreen() {
  const { width } = useWindowDimensions();
  const tablet = isTabletLayout(width);
  const auth = useAuth();
  const nav = useNavigation();
  const cart = useSalesCart();
  const insets = useSafeAreaInsets();
  const tabPadding = contentBottomPadding({ bottomInset: insets.bottom });
  const phoneStickyPadding = contentBottomPadding({
    bottomInset: insets.bottom,
    stickyBarHeight: layout.stickyBarHeight,
  });
  const [query, setQuery] = useState("");
  const debounced = useDebounced(query.trim(), 300);
  const [rows, setRows] = useState<CatalogRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const lastScanRef = useRef<{ code: string; at: number } | null>(null);
  const wedgeRef = useRef<any>(null);
  const [wedgeValue, setWedgeValue] = useState("");
  const [imgCtx, setImgCtx] = useState<{ baseUrl: string; headers: Record<string, string> } | null>(null);
  const [imeiPrompt, setImeiPrompt] = useState<PhoneListItem | null>(null);
  const [imeiValue, setImeiValue] = useState("");
  const [imeiError, setImeiError] = useState<string | null>(null);
  const [imeiBusy, setImeiBusy] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutKey, setCheckoutKey] = useState<string | null>(null);
  const [checkoutSaving, setCheckoutSaving] = useState(false);
  const [saleResult, setSaleResult] = useState<SaleCreateResponse | null>(null);

  useEffect(() => {
    void getApiImageContext().then(setImgCtx);
  }, []);

  useEffect(() => {
    if (nav.currentRoute !== "sales") {
      nav.setGuard(null);
      return;
    }
    nav.setGuard((next) => {
      if (next === "sales") return true;
      if (cart.isEmpty) return true;
      return new Promise<boolean>((resolve) => {
        Alert.alert(
          "ترك البيع",
          "السلة تحتوي أصنافًا. هل تريد ترك الشاشة وفقد محتويات السلة؟",
          [
            { text: "البقاء", style: "cancel", onPress: () => resolve(false) },
            {
              text: "ترك الشاشة",
              style: "destructive",
              onPress: () => {
                cart.clear();
                resolve(true);
              },
            },
          ],
        );
      });
    });
    return () => nav.setGuard(null);
  }, [nav, cart.isEmpty, cart.clear, nav.currentRoute]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [products, phones] = await Promise.all([
        api.listProducts({ search: debounced, page: 1, page_size: 20, active: "1" }),
        api.listPhones({ search: debounced, page: 1, page_size: 20, status: "in_stock" }),
      ]);
      const next: CatalogRow[] = [
        ...products.items.map((p) => ({ ...p, rowKind: "product" as const })),
        ...phones.items.map((p) => ({ ...p, rowKind: "phone" as const })),
      ];
      setRows(next);
    } catch (e) {
      const view = await auth.handleError(e);
      if (view.message !== FORBIDDEN_SCREEN_MESSAGE) setError(view.message);
    } finally {
      setLoading(false);
    }
  }, [debounced, auth]);

  useEffect(() => {
    void load();
  }, [load]);

  const onAddProduct = useCallback((p: ProductListItem) => {
    if (p.current_qty <= 0) return;
    cart.addProduct({
      productId: p.id,
      name: p.name,
      barcode: p.barcode,
      price: p.sale_price,
      stock: p.current_qty,
      thumbPath: p.thumb_path,
    });
  }, [cart]);

  const openImeiPrompt = useCallback((phone: PhoneListItem) => {
    setImeiPrompt(phone);
    setImeiValue(phone.imei || "");
    setImeiError(null);
  }, []);

  const confirmImei = useCallback(async () => {
    if (!imeiPrompt) return;
    const imei = imeiValue.trim();
    if (!imei) {
      setImeiError("أدخل رقم IMEI");
      return;
    }
    setImeiBusy(true);
    setImeiError(null);
    try {
      const res = await api.listPhones({ search: imei, page: 1, page_size: 10, status: "in_stock" });
      const match = res.items.find((p) => p.imei === imei || p.imei2 === imei);
      if (!match) {
        setImeiError("رقم IMEI غير متوفر في المخزون");
        return;
      }
      if (match.status !== "in_stock") {
        setImeiError("هذا الهاتف غير متوفر للبيع");
        return;
      }
      const added = cart.addPhone({
        phoneId: match.id,
        name: phoneLabel(match),
        imei: match.imei,
        price: match.sale_price,
        thumbPath: match.thumb_path,
      });
      if (!added.added) {
        setImeiError("رقم IMEI موجود بالفعل في السلة");
        return;
      }
      setImeiPrompt(null);
      setImeiValue("");
    } catch (e) {
      const view = await auth.handleError(e);
      setImeiError(view.message);
    } finally {
      setImeiBusy(false);
    }
  }, [imeiPrompt, imeiValue, cart, auth]);

  const handleBarcode = useCallback(async (raw: string) => {
    const code = raw.trim();
    if (!code) return;
    const now = Date.now();
    if (!shouldAcceptBarcodeScan(lastScanRef.current, code, now)) return;
    lastScanRef.current = { code, at: now };
    try {
      const res = await api.listProducts({ search: code, page: 1, page_size: 20, active: "1" });
      const exact = res.items.find((p) => p.barcode === code);
      if (!exact) {
        setScanError("المنتج غير موجود");
        Alert.alert("باركود", "المنتج غير موجود");
        return;
      }
      if (exact.current_qty <= 0) {
        setScanError("المنتج غير متوفر في المخزون");
        Alert.alert("باركود", "المنتج غير متوفر في المخزون");
        return;
      }
      cart.addProduct({
        productId: exact.id,
        name: exact.name,
        barcode: exact.barcode,
        price: exact.sale_price,
        stock: exact.current_qty,
        thumbPath: exact.thumb_path,
      });
      Vibration.vibrate(30);
      setScanError(null);
    } catch (e) {
      const view = await auth.handleError(e);
      setScanError(view.message);
    }
  }, [cart, auth]);

  const onWedgeSubmit = useCallback(() => {
    const code = wedgeValue.trim();
    setWedgeValue("");
    if (code) void handleBarcode(code);
  }, [wedgeValue, handleBarcode]);

  const totalLabel = formatEGP(cart.totals.total);

  const openCheckout = useCallback(() => {
    const kind = cartSaleKind(cart.cart.items);
    if (kind === "empty") return;
    if (kind === "mixed") {
      Alert.alert("تنبيه", "لا يمكن دمج منتجات وهواتف في نفس الفاتورة. أكمل عملية بيع واحدة أولاً.");
      return;
    }
    setSaleResult(null);
    setCheckoutKey((k) => k ?? makeIdempotencyKey());
    setCheckoutOpen(true);
    setCartOpen(false);
  }, [cart.cart.items]);

  const closeCheckout = useCallback(() => {
    setCheckoutOpen(false);
    setCheckoutKey(null);
    setCheckoutSaving(false);
  }, []);

  const handleSaleSuccess = useCallback((result: SaleCreateResponse) => {
    setSaleResult(result);
    cart.clear();
    setCheckoutOpen(false);
    setCheckoutKey(null);
    setCheckoutSaving(false);
  }, [cart]);

  const startNewSale = useCallback(() => {
    setSaleResult(null);
    setCheckoutKey(null);
    setCheckoutOpen(false);
    setCheckoutSaving(false);
  }, []);

  const renderRow = ({ item }: { item: CatalogRow }) => {
    const out = isOutOfStock(item);
    const title = item.rowKind === "product" ? item.name : phoneLabel(item);
    const subtitle =
      item.rowKind === "product"
        ? `السعر: ${formatEGP(item.sale_price)} · المخزون: ${item.current_qty}`
        : `IMEI: ${item.imei} · السعر: ${formatEGP(item.sale_price)}`;
    const thumbUri =
      imgCtx && item.rowKind === "product" && item.thumb_path
        ? `${imgCtx.baseUrl}/api/v1/products/${item.id}/image?variant=thumb`
        : null;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        onPress={() => {
          if (out) return;
          if (item.rowKind === "product") onAddProduct(item);
          else openImeiPrompt(item);
        }}
        style={[styles.row, out ? styles.rowOut : null]}
      >
        {thumbUri ? (
          <Image
            source={{ uri: thumbUri, headers: imgCtx?.headers }}
            style={styles.thumb}
          />
        ) : (
          <View style={[styles.thumb, styles.thumbFallback]}>
            <AppText style={styles.thumbFallbackText}>{item.rowKind === "phone" ? "هاتف" : "صنف"}</AppText>
          </View>
        )}
        <View style={styles.rowBody}>
          <AppText style={styles.rowTitle} numberOfLines={2}>{title}</AppText>
          <AppText style={styles.rowSub} numberOfLines={2}>{subtitle}</AppText>
          {out ? <AppText style={styles.outText}>غير متوفر</AppText> : null}
        </View>
        <View style={styles.addPill}>
          <AppText style={styles.addPillText}>{out ? "—" : "إضافة"}</AppText>
        </View>
      </Pressable>
    );
  };

  const successView = saleResult ? (
    <View style={styles.cartPane}>
      <ScreenHeader icon="✓" title="تم حفظ الفاتورة" subtitle={`فاتورة رقم ${saleResult.number}`} />
      <Card>
        <View style={styles.totalRow}><AppText style={styles.totalLabel}>رقم الفاتورة</AppText><AppText style={styles.totalValue}>{saleResult.number}</AppText></View>
        <View style={styles.totalRow}><AppText style={styles.totalLabel}>المدفوع</AppText><AppText style={styles.totalValue}>{formatEGP(saleResult.paid)}</AppText></View>
        <View style={styles.totalRow}>
          <AppText style={[styles.totalLabel, saleResult.remaining > 0 ? styles.debtText : null]}>{saleResult.remaining > 0 ? "باقي عليه" : "المتبقي"}</AppText>
          <AppText style={[styles.totalValue, saleResult.remaining > 0 ? styles.debtText : null]}>{formatEGP(saleResult.remaining)}</AppText>
        </View>
      </Card>
      <Button label="بيع جديد" onPress={startNewSale} />
    </View>
  ) : null;

  const cartView = (
    <View style={styles.cartPane}>
      <View style={styles.cartHeader}>
        <AppText style={styles.cartTitle}>السلة</AppText>
        <AppText style={styles.cartCount}>{cart.count} صنف</AppText>
      </View>
      {cart.cart.items.length === 0 ? (
        <EmptyState message="السلة فارغة" />
      ) : (
        <FlatList
          data={cart.cart.items}
          keyExtractor={(item) => item.key}
          style={styles.listFlex}
          contentContainerStyle={styles.cartList}
          renderItem={({ item }) => (
            <CartRow item={item} onQty={cart.changeQty} onRemove={cart.removeItem} />
          )}
        />
      )}
      <View style={styles.totalBox}>
        <View style={styles.totalRow}>
          <AppText style={styles.totalLabel}>الإجمالي</AppText>
          <AppText style={styles.totalValue}>{totalLabel}</AppText>
        </View>
        <AppText style={styles.totalHint}>معاينة قبل الحفظ — الخادم هو المرجع عند الحفظ</AppText>
        <Button label="إتمام البيع" onPress={openCheckout} disabled={cart.isEmpty} disabledReason={cart.isEmpty ? "أضف أصنافًا إلى السلة أولاً" : undefined} />
        <Button label="تفريغ السلة" onPress={cart.clear} tone="quiet" disabled={cart.isEmpty} />
      </View>
    </View>
  );

  const productsPane = (
    <View style={styles.productsPane}>
      <ScreenHeader icon="₪" title="نقطة البيع" subtitle="ابحث بالاسم أو الباركود أو امسح الصنف" />
      <Card>
        <Field label="بحث" value={query} onChangeText={setQuery} placeholder="اسم الصنف أو الباركود" />
        <View style={styles.actionsRow}>
          <Button
            label="مسح باركود"
            onPress={async () => {
              setScanError(null);
              if (!permission?.granted) {
                const res = await requestPermission();
                if (!res.granted) return;
              }
              setScanOpen(true);
            }}
          />
          <Button
            label="قارئ خارجي"
            onPress={() => wedgeRef.current?.focus()}
            tone="quiet"
          />
        </View>
        <TextInput
          ref={wedgeRef}
          value={wedgeValue}
          onChangeText={setWedgeValue}
          onSubmitEditing={onWedgeSubmit}
          placeholder="قارئ الباركود"
          style={styles.wedgeInput}
          autoCapitalize="none"
          autoCorrect={false}
          blurOnSubmit={false}
          showSoftInputOnFocus={false}
        />
        {error ? <ErrorBanner message={error} /> : null}
        {scanError ? <ErrorBanner message={scanError} /> : null}
      </Card>
      {loading ? <LoadingState label="جارٍ تحميل المنتجات..." /> : null}
      {!loading && rows.length === 0 ? <EmptyState message="لا توجد نتائج" /> : null}
      <FlatList
        data={rows}
        keyExtractor={(item) => `${item.rowKind}-${item.id}`}
        renderItem={renderRow}
        style={styles.listFlex}
        contentContainerStyle={styles.list}
      />
    </View>
  );

  const checkoutNode = checkoutOpen && checkoutKey ? (
    <SaleCheckout
      cart={cart.cart}
      total={cart.totals.total}
      idempotencyKey={checkoutKey}
      onCancel={closeCheckout}
      onSuccess={handleSaleSuccess}
      onSavingChange={setCheckoutSaving}
    />
  ) : null;

  return (
    <View style={styles.root}>
      {tablet ? (
        <View style={[styles.tabletRow, { paddingBottom: tabPadding }]}>
          <View style={styles.tabletProducts}>{productsPane}</View>
          <View style={styles.tabletCart}>
            {checkoutNode ? (
              <View style={styles.checkoutPane}>{checkoutNode}</View>
            ) : (successView ?? cartView)}
          </View>
        </View>
      ) : (
        <View style={styles.phoneCol}>
          <View style={styles.phoneProducts}>{productsPane}</View>
          <View style={{ paddingBottom: tabPadding }}>
            <Pressable style={styles.stickyBar} onPress={() => setCartOpen(true)} accessibilityRole="button">
              <AppText style={styles.stickyText}>السلة: {cart.count} · {totalLabel}</AppText>
              <AppText style={styles.stickyOpen}>عرض السلة</AppText>
            </Pressable>
          </View>
        </View>
      )}

      <Modal visible={!tablet && (cartOpen || !!saleResult)} animationType="slide" onRequestClose={() => { if (saleResult) startNewSale(); else setCartOpen(false); }}>
        <View style={[styles.modalRoot, { paddingTop: Math.max(insets.top, spacing.md) }]}>
          <View style={styles.modalHeader}>
            <Button label="إغلاق" onPress={() => { if (saleResult) startNewSale(); else setCartOpen(false); }} tone="quiet" />
          </View>
          {successView ?? cartView}
        </View>
      </Modal>

      <Modal visible={!tablet && checkoutOpen && !!checkoutKey} animationType="slide" onRequestClose={() => { if (!checkoutSaving) closeCheckout(); }}>
        <View style={[styles.modalRoot, { paddingTop: Math.max(insets.top, spacing.md) }]}>
          <View style={styles.modalHeader}>
            <Button label="إغلاق" onPress={() => { if (!checkoutSaving) closeCheckout(); }} tone="quiet" disabled={checkoutSaving} disabledReason={checkoutSaving ? "انتظر حتى اكتمال حفظ الفاتورة" : undefined} />
          </View>
          <View style={styles.checkoutPane}>{checkoutNode}</View>
        </View>
      </Modal>

      <Modal visible={scanOpen} animationType="slide" onRequestClose={() => setScanOpen(false)}>
        <View style={[styles.modalRoot, { paddingTop: Math.max(insets.top, spacing.md) }]}>
          <View style={styles.modalHeader}>
            <Button label="إغلاق" onPress={() => setScanOpen(false)} tone="quiet" />
          </View>
          {permission?.granted ? (
            <CameraView
              style={styles.camera}
              barcodeScannerSettings={{ barcodeTypes: [...BARCODE_TYPES] }}
              onBarcodeScanned={({ data }) => {
                if (data) void handleBarcode(data);
              }}
            />
          ) : (
            <EmptyState message="يلزم السماح بالكاميرا لمسح الباركود" />
          )}
          <View style={styles.scanHintBox}>
            <AppText style={styles.scanHint}>وجّه الكاميرا نحو الباركود</AppText>
          </View>
        </View>
      </Modal>

      <Modal visible={!!imeiPrompt} transparent animationType="fade" onRequestClose={() => setImeiPrompt(null)}>
        <View style={styles.imeiOverlay}>
          <Card>
            <Title>إضافة هاتف</Title>
            <Subtitle>{imeiPrompt ? phoneLabel(imeiPrompt) : ""}</Subtitle>
            <Field label="رقم IMEI" value={imeiValue} onChangeText={setImeiValue} placeholder="امسح أو أدخل IMEI" error={imeiError} />
            <View style={styles.actionsRow}>
              <Button label="تأكيد" onPress={confirmImei} loading={imeiBusy} />
              <Button label="إلغاء" onPress={() => setImeiPrompt(null)} tone="quiet" />
            </View>
          </Card>
        </View>
      </Modal>
    </View>
  );
}

function CartRow({
  item,
  onQty,
  onRemove,
}: {
  item: CartItem;
  onQty: (key: string, qty: number) => void;
  onRemove: (key: string) => void;
}) {
  return (
    <View style={styles.cartRow}>
      <View style={styles.cartRowBody}>
        <AppText style={styles.cartRowTitle} numberOfLines={2}>{item.name}</AppText>
        <AppText style={styles.cartRowSub}>
          {formatEGP(item.price)}
          {item.kind === "phone" ? ` · IMEI ${item.imei}` : ""}
        </AppText>
      </View>
      {item.kind === "product" ? (
        <View style={styles.qtyBox}>
          <Pressable style={styles.qtyBtn} onPress={() => onQty(item.key, item.qty - 1)} accessibilityRole="button">
            <AppText style={styles.qtyBtnText}>−</AppText>
          </Pressable>
          <AppText style={styles.qtyText}>{item.qty}</AppText>
          <Pressable style={styles.qtyBtn} onPress={() => onQty(item.key, item.qty + 1)} accessibilityRole="button">
            <AppText style={styles.qtyBtnText}>+</AppText>
          </Pressable>
        </View>
      ) : (
        <AppText style={styles.qtyText}>1</AppText>
      )}
      <Pressable style={styles.removeBtn} onPress={() => onRemove(item.key)} accessibilityRole="button">
        <AppText style={styles.removeBtnText}>حذف</AppText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  tabletRow: { flex: 1, flexDirection: "row", padding: spacing.md, gap: spacing.md },
  tabletProducts: {
    flex: 3,
    backgroundColor: colors.white,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: "hidden",
    ...elevation.card,
  },
  tabletCart: {
    flex: 2,
    maxWidth: 440,
    backgroundColor: colors.white,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: "hidden",
    ...elevation.card,
  },
  phoneCol: { flex: 1 },
  phoneProducts: { flex: 1 },
  productsPane: { flex: 1, padding: spacing.md, gap: spacing.md },
  listFlex: { flex: 1 },
  list: { gap: spacing.sm, paddingBottom: spacing.lg },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.input,
    padding: spacing.md,
    minHeight: 80,
  },
  rowOut: { opacity: 0.55 },
  thumb: { width: 56, height: 56, borderRadius: 14, backgroundColor: colors.brandSoft },
  thumbFallback: { alignItems: "center", justifyContent: "center" },
  thumbFallbackText: { color: colors.muted, fontSize: 11, fontWeight: "700" },
  rowBody: { flex: 1, gap: 2 },
  rowTitle: { color: colors.text, fontSize: 15, fontWeight: "700", textAlign: "right" },
  rowSub: { color: colors.muted, fontSize: 12, textAlign: "right" },
  outText: { color: colors.red, fontSize: 12, fontWeight: "700", textAlign: "right" },
  addPill: {
    minWidth: 68,
    minHeight: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.md,
  },
  addPillText: { color: colors.brandDark, fontWeight: "700", fontSize: 13 },
  cartPane: { flex: 1, padding: spacing.md, gap: spacing.sm },
  checkoutPane: { flex: 1, padding: spacing.md },
  cartHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cartTitle: { ...typeScale.section, color: colors.navy, textAlign: "right" },
  cartCount: { color: colors.muted, fontSize: 13 },
  cartList: { gap: spacing.sm, paddingBottom: spacing.sm },
  cartRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.input,
    padding: spacing.md,
  },
  cartRowBody: { flex: 1, gap: 2 },
  cartRowTitle: { color: colors.text, fontSize: 14, fontWeight: "700", textAlign: "right" },
  cartRowSub: { color: colors.muted, fontSize: 12, textAlign: "right" },
  qtyBox: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  qtyBtn: {
    width: 40,
    height: 40,
    borderRadius: radii.pill,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  qtyBtnText: { fontSize: 18, fontWeight: "700", color: colors.brandDark },
  qtyText: { minWidth: 24, textAlign: "center", fontSize: 15, fontWeight: "700", color: colors.text },
  removeBtn: { minHeight: 40, paddingHorizontal: spacing.sm, justifyContent: "center" },
  removeBtnText: { color: colors.red, fontSize: 12, fontWeight: "700" },
  totalBox: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.md, gap: spacing.sm },
  totalRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  totalLabel: { fontSize: 16, fontWeight: "700", color: colors.text },
  totalValue: { fontSize: 22, fontWeight: "800", color: colors.navy },
  debtText: { color: colors.red },
  totalHint: { fontSize: 11, color: colors.muted, textAlign: "right" },
  stickyBar: {
    minHeight: layout.stickyBarHeight,
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: colors.brand,
    borderRadius: radii.pill,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    ...elevation.floating,
  },
  stickyText: { color: colors.white, fontSize: 16, fontWeight: "800" },
  stickyOpen: { color: colors.white, fontSize: 14, fontWeight: "700" },
  modalRoot: { flex: 1, backgroundColor: colors.surface, paddingTop: spacing.xl },
  modalHeader: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, alignItems: "flex-start" },
  camera: { flex: 1 },
  scanHintBox: { padding: spacing.lg },
  scanHint: { textAlign: "center", color: colors.text, fontSize: 15, fontWeight: "600" },
  imeiOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.35)",
    justifyContent: "center",
    padding: spacing.xl,
  },
  actionsRow: { flexDirection: "row", gap: spacing.sm },
  wedgeInput: { position: "absolute", opacity: 0, height: 1, width: 1 },
});
