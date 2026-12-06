import { CameraView, useCameraPermissions } from "expo-camera";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  Alert,
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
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
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { shouldAcceptBarcodeScan } from "../sales/barcode";
import { type CartItem } from "../sales/cart";
import { cartSaleKind, makeIdempotencyKey } from "../sales/checkout";
import { normalizeDigits, parseQtyInput } from "../sales/qtyInput";
import { SaleCheckout } from "../sales/SaleCheckout";
import { SaleReceiptView } from "../sales/SaleReceiptView";
import { findExactBarcode, findExactImei, looksLikeCode, normalizeCode } from "../sales/scanMatch";
import { useSalesCart } from "../sales/SalesCartContext";
import { useAuth } from "../state/AuthProvider";
import { Icon } from "../components/Icon";
import {
  AppBar,
  AppText,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingState,
  Subtitle,
  Title,
  colors,
} from "../components/ui";
import { controlHeight, radii, spacing } from "../theme";

interface ProductRow extends ProductListItem {
  rowKind: "product";
}
interface PhoneRow extends PhoneListItem {
  rowKind: "phone";
}
type CatalogRow = ProductRow | PhoneRow;
type SaleKind = "products" | "phones";
type ImageContext = { baseUrl: string; headers: Record<string, string> };

const BARCODE_TYPES = ["ean13", "ean8", "code128"] as const;

const SALE_KINDS: Array<{ key: SaleKind; label: string; icon: string }> = [
  { key: "products", label: "منتجات وقطع غيار", icon: "package" },
  { key: "phones", label: "هواتف", icon: "smartphone" },
];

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

/** Product photo with an icon in its place when there is none. */
function Thumb({
  ctx,
  productId,
  hasImage,
  fallbackIcon,
}: {
  ctx: ImageContext | null;
  productId: number | null;
  hasImage: boolean;
  fallbackIcon: string;
}) {
  if (ctx && productId !== null && hasImage) {
    return (
      <Image
        source={{ uri: `${ctx.baseUrl}/api/v1/products/${productId}/image?variant=thumb`, headers: ctx.headers }}
        style={styles.thumb}
      />
    );
  }
  return (
    <View style={[styles.thumb, styles.thumbFallback]}>
      <Icon name={fallbackIcon} size={22} color={colors.muted} />
    </View>
  );
}

/**
 * New sale, step 1 of 2: pick the sale type, find items, set quantities, review the totals.
 * Nothing is listed until the cashier types or scans; step 2 (SaleCheckout) takes the payment.
 * The invoice date is always today and is set when the sale is saved.
 */
export function NewSaleScreen({ onExit }: { onExit: () => void }) {
  const auth = useAuth();
  const nav = useNavigation();
  const cart = useSalesCart();
  const insets = useSafeAreaInsets();
  const [saleKind, setSaleKind] = useState<SaleKind>(() =>
    cartSaleKind(cart.cart.items) === "phones" ? "phones" : "products",
  );
  const [query, setQuery] = useState("");
  const trimmed = query.trim();
  const debounced = useDebounced(trimmed, looksLikeCode(trimmed) ? 120 : 300);
  const [rows, setRows] = useState<CatalogRow[]>([]);
  const [rowsFor, setRowsFor] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanNote, setScanNote] = useState<string | null>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const lastScanRef = useRef<{ code: string; at: number } | null>(null);
  const [imgCtx, setImgCtx] = useState<ImageContext | null>(null);
  const [imeiPrompt, setImeiPrompt] = useState<PhoneListItem | null>(null);
  const [imeiValue, setImeiValue] = useState("");
  const [imeiError, setImeiError] = useState<string | null>(null);
  const [imeiBusy, setImeiBusy] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutKey, setCheckoutKey] = useState<string | null>(null);
  const [checkoutSaving, setCheckoutSaving] = useState(false);
  const [saleResult, setSaleResult] = useState<SaleCreateResponse | null>(null);
  // A new invoice is a full-screen page: no bottom bar, no "+".
  useHideTabBar(true);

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

  // Search only runs for what the cashier typed, and only in the chosen sale type.
  useEffect(() => {
    if (!debounced) {
      setRows([]);
      setRowsFor("");
      setLoading(false);
      setError(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setError(null);
    const request: Promise<CatalogRow[]> =
      saleKind === "products"
        ? api
            .listProducts({ search: debounced, page: 1, page_size: 20, active: "1" })
            .then((res) => res.items.map((p) => ({ ...p, rowKind: "product" as const })))
        : api
            .listPhones({ search: debounced, page: 1, page_size: 20, status: "in_stock" })
            .then((res) => res.items.map((p) => ({ ...p, rowKind: "phone" as const })));
    request
      .then((next) => {
        if (!alive) return;
        setRows(next);
        setRowsFor(debounced);
      })
      .catch(async (e) => {
        const view = await auth.handleError(e);
        if (alive && view.message !== FORBIDDEN_SCREEN_MESSAGE) setError(view.message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [debounced, saleKind, auth]);

  const addPhoneRow = useCallback((phone: PhoneListItem) => {
    return cart.addPhone({
      phoneId: phone.id,
      name: phoneLabel(phone),
      imei: phone.imei,
      price: phone.sale_price,
      thumbPath: phone.thumb_path,
    });
  }, [cart]);

  // A typed or scanned code that matches exactly is added at once; no tap and no Enter needed.
  useEffect(() => {
    if (!debounced || rowsFor !== debounced || trimmed !== debounced) return;
    const code = normalizeCode(debounced);
    if (!looksLikeCode(code)) return;
    if (saleKind === "products") {
      const hit = findExactBarcode(rows.filter((r): r is ProductRow => r.rowKind === "product"), code);
      if (!hit) return;
      const now = Date.now();
      if (!shouldAcceptBarcodeScan(lastScanRef.current, code, now)) return;
      lastScanRef.current = { code, at: now };
      if (isOutOfStock(hit)) {
        setScanError("المنتج غير متوفر في المخزون");
        return;
      }
      cart.addProduct({
        productId: hit.id,
        name: hit.name,
        barcode: hit.barcode,
        price: hit.sale_price,
        stock: hit.current_qty,
        thumbPath: hit.thumb_path,
      });
      Vibration.vibrate(30);
      setScanError(null);
      setQuery("");
      return;
    }
    const phone = findExactImei(rows.filter((r): r is PhoneRow => r.rowKind === "phone"), code);
    if (!phone) return;
    const now = Date.now();
    if (!shouldAcceptBarcodeScan(lastScanRef.current, code, now)) return;
    lastScanRef.current = { code, at: now };
    const added = addPhoneRow(phone);
    if (!added.added) {
      setScanError("رقم IMEI موجود بالفعل في السلة");
      return;
    }
    Vibration.vibrate(30);
    setScanError(null);
    setQuery("");
  }, [rows, rowsFor, debounced, trimmed, saleKind, cart, addPhoneRow]);

  const changeKind = useCallback((next: SaleKind) => {
    if (next === saleKind) return;
    const apply = () => {
      cart.clear();
      setSaleKind(next);
      setQuery("");
      setScanError(null);
    };
    if (cart.isEmpty) {
      apply();
      return;
    }
    Alert.alert("تغيير نوع البيع", "سيتم تفريغ الفاتورة الحالية.", [
      { text: "إلغاء", style: "cancel" },
      { text: "تغيير", style: "destructive", onPress: apply },
    ]);
  }, [saleKind, cart]);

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
    setQuery("");
  }, [cart]);

  const openImeiPrompt = useCallback((phone: PhoneListItem) => {
    setImeiPrompt(phone);
    setImeiValue(phone.imei || "");
    setImeiError(null);
  }, []);

  const confirmImei = useCallback(async () => {
    if (!imeiPrompt) return;
    const imei = normalizeCode(imeiValue);
    if (!imei) {
      setImeiError("أدخل رقم IMEI");
      return;
    }
    setImeiBusy(true);
    setImeiError(null);
    try {
      const res = await api.listPhones({ search: imei, page: 1, page_size: 10, status: "in_stock" });
      const match = findExactImei(res.items, imei);
      if (!match) {
        setImeiError("رقم IMEI غير متوفر في المخزون");
        return;
      }
      if (match.status !== "in_stock") {
        setImeiError("هذا الهاتف غير متوفر للبيع");
        return;
      }
      const added = addPhoneRow(match);
      if (!added.added) {
        setImeiError("رقم IMEI موجود بالفعل في السلة");
        return;
      }
      setImeiPrompt(null);
      setImeiValue("");
      setQuery("");
    } catch (e) {
      const view = await auth.handleError(e);
      setImeiError(view.message);
    } finally {
      setImeiBusy(false);
    }
  }, [imeiPrompt, imeiValue, addPhoneRow, auth]);

  /** Camera or Enter on the search box. `silent` is for typed text, which may just be a name. */
  const handleBarcode = useCallback(async (raw: string, silent = false): Promise<boolean> => {
    const code = normalizeCode(raw);
    if (!code) return false;
    const now = Date.now();
    if (!shouldAcceptBarcodeScan(lastScanRef.current, code, now)) return false;
    lastScanRef.current = { code, at: now };
    try {
      if (saleKind === "phones") {
        const res = await api.listPhones({ search: code, page: 1, page_size: 10, status: "in_stock" });
        const phone = findExactImei(res.items, code);
        if (!phone) {
          if (!silent) {
            setScanError("الهاتف غير موجود في المخزون");
            Alert.alert("باركود", "الهاتف غير موجود في المخزون");
          }
          return false;
        }
        const added = addPhoneRow(phone);
        if (!added.added) {
          setScanError("رقم IMEI موجود بالفعل في السلة");
          return false;
        }
        Vibration.vibrate(30);
        setScanError(null);
        setScanNote(`تمت إضافة: ${phoneLabel(phone)}`);
        return true;
      }
      const res = await api.listProducts({ search: code, page: 1, page_size: 20, active: "1" });
      const exact = findExactBarcode(res.items, code);
      if (!exact) {
        if (!silent) {
          setScanError("المنتج غير موجود");
          Alert.alert("باركود", "المنتج غير موجود");
        }
        return false;
      }
      if (exact.current_qty <= 0) {
        setScanError("المنتج غير متوفر في المخزون");
        Alert.alert("باركود", "المنتج غير متوفر في المخزون");
        return false;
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
      setScanNote(`تمت إضافة: ${exact.name}`);
      return true;
    } catch (e) {
      const view = await auth.handleError(e);
      setScanError(view.message);
      return false;
    }
  }, [saleKind, cart, addPhoneRow, auth]);

  // A hardware barcode reader types the code into the search box and presses Enter.
  const onSearchSubmit = useCallback(() => {
    const code = query.trim();
    if (!code) return;
    void handleBarcode(code, true).then((added) => {
      if (added) setQuery("");
    });
  }, [query, handleBarcode]);

  const openScanner = useCallback(async () => {
    setScanError(null);
    setScanNote(null);
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) return;
    }
    setScanOpen(true);
  }, [permission, requestPermission]);

  const confirmClear = useCallback(() => {
    Alert.alert("تفريغ الفاتورة", "سيتم حذف كل الأصناف المضافة.", [
      { text: "إلغاء", style: "cancel" },
      { text: "تفريغ", style: "destructive", onPress: () => cart.clear() },
    ]);
  }, [cart]);

  const subtotal = cart.cart.items.reduce((sum, item) => sum + item.price * item.qty, 0);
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

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      onExit();
      return true;
    });
    return () => subscription.remove();
  }, [onExit]);

  const renderResult = (item: CatalogRow) => {
    const out = isOutOfStock(item);
    const title = item.rowKind === "product" ? item.name : phoneLabel(item);
    const subtitle =
      item.rowKind === "product"
        ? `${formatEGP(item.sale_price)} · المخزون: ${item.current_qty}`
        : `IMEI ${item.imei} · ${formatEGP(item.sale_price)}`;
    return (
      <Pressable
        key={`${item.rowKind}-${item.id}`}
        accessibilityRole="button"
        accessibilityLabel={title}
        onPress={() => {
          if (out) return;
          if (item.rowKind === "product") onAddProduct(item);
          else openImeiPrompt(item);
        }}
        style={[styles.result, out ? styles.resultOut : null]}
      >
        <Thumb
          ctx={imgCtx}
          productId={item.rowKind === "product" ? item.id : null}
          hasImage={item.rowKind === "product" && !!item.thumb_path}
          fallbackIcon={item.rowKind === "phone" ? "smartphone" : "package"}
        />
        <View style={styles.resultBody}>
          <AppText style={styles.resultTitle} numberOfLines={2}>{title}</AppText>
          <AppText style={styles.resultSub} numberOfLines={1}>{subtitle}</AppText>
        </View>
        {out ? (
          <View style={styles.outBadge}>
            <Icon name="package-x" size={14} color={colors.red} />
            <AppText style={styles.outText}>غير متوفر</AppText>
          </View>
        ) : (
          <View style={styles.addPill}>
            <Icon name="plus" size={18} color={colors.brandDark} />
          </View>
        )}
      </Pressable>
    );
  };

  const searching = trimmed.length > 0;
  const waiting = searching && (loading || trimmed !== debounced);

  const successView = saleResult ? (
    <SaleReceiptView
      sale={saleResult}
      onNew={startNewSale}
      onExit={() => {
        startNewSale();
        onExit();
      }}
    />
  ) : null;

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
      <AppBar
        title="فاتورة بيع جديدة"
        subtitle={cart.isEmpty ? "ابحث عن منتج لإضافته" : `${cart.count} صنف في الفاتورة`}
        onBack={onExit}
      />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.column}>
            <Card>
              <AppText style={styles.sectionLabel}>نوع البيع</AppText>
              <View style={styles.kindRow}>
                {SALE_KINDS.map((kind) => {
                  const active = kind.key === saleKind;
                  return (
                    <Pressable
                      key={kind.key}
                      style={[styles.kindBtn, active ? styles.kindBtnActive : null]}
                      onPress={() => changeKind(kind.key)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                    >
                      <Icon name={kind.icon} size={18} color={active ? colors.brandDark : colors.muted} />
                      <AppText style={[styles.kindText, active ? styles.kindTextActive : null]}>{kind.label}</AppText>
                    </Pressable>
                  );
                })}
              </View>
            </Card>

            <Card>
              <AppText style={styles.sectionLabel}>{saleKind === "phones" ? "بحث عن هاتف" : "بحث عن منتج"}</AppText>
              <View style={styles.searchRow}>
                <View style={styles.searchBox}>
                  <Icon name="search" size={18} color={colors.muted} />
                  <TextInput
                    style={styles.searchInput}
                    value={query}
                    onChangeText={setQuery}
                    onSubmitEditing={onSearchSubmit}
                    placeholder={saleKind === "phones" ? "الموديل أو IMEI" : "اسم المنتج أو الباركود"}
                    placeholderTextColor={colors.muted}

                    returnKeyType="search"
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                </View>
                <Pressable
                  style={styles.scanBtn}
                  onPress={() => void openScanner()}
                  accessibilityRole="button"
                  accessibilityLabel="مسح باركود"
                >
                  <Icon name="scan-barcode" size={22} color={colors.brandDark} />
                </Pressable>
              </View>
              {error ? <ErrorBanner message={error} /> : null}
              {scanError ? <ErrorBanner message={scanError} /> : null}
              {searching ? (
                waiting ? (
                  <LoadingState label="جارٍ البحث..." />
                ) : rows.length === 0 ? (
                  <EmptyState message="لا توجد نتائج" />
                ) : (
                  <View style={styles.results}>{rows.map(renderResult)}</View>
                )
              ) : null}
            </Card>

            <Card>
              <View style={styles.itemsHeader}>
                <AppText style={styles.sectionLabel}>الأصناف المضافة</AppText>
                {cart.isEmpty ? null : (
                  <Pressable style={styles.clearBtn} onPress={confirmClear} accessibilityRole="button" hitSlop={8}>
                    <Icon name="trash-2" size={15} color={colors.red} />
                    <AppText style={styles.clearText}>تفريغ</AppText>
                  </Pressable>
                )}
              </View>
              {cart.isEmpty ? (
                <View style={styles.emptyCart}>
                  <Icon name="shopping-cart" size={30} color={colors.muted} />
                  <AppText style={styles.emptyCartText}>أضف صنفًا واحدًا على الأقل</AppText>
                </View>
              ) : (
                <View style={styles.lines}>
                  {cart.cart.items.map((item) => (
                    <CartLine key={item.key} item={item} ctx={imgCtx} onQty={cart.changeQty} onRemove={cart.removeItem} />
                  ))}
                </View>
              )}
            </Card>

            <Card>
              <View style={styles.totalRow}>
                <AppText style={styles.totalLabel}>الإجمالي قبل الضريبة</AppText>
                <AppText style={styles.totalValueSm}>{formatEGP(subtotal)}</AppText>
              </View>
              <View style={styles.divider} />
              <View style={styles.totalRow}>
                <View style={styles.finalLabelRow}>
                  <Icon name="receipt" size={18} color={colors.brandDark} />
                  <AppText style={styles.finalLabel}>الإجمالي النهائي</AppText>
                </View>
                <AppText style={styles.finalValue}>{totalLabel}</AppText>
              </View>
            </Card>
          </View>
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
          <View style={styles.column}>
            <Button label="متابعة للدفع" icon="banknote" onPress={openCheckout} disabled={cart.isEmpty} />
          </View>
        </View>
      </KeyboardAvoidingView>

      <Modal visible={!!saleResult} animationType="slide" onRequestClose={startNewSale}>
        <View style={[styles.modalRoot, { paddingTop: Math.max(insets.top, spacing.md) }]}>
          {successView}
        </View>
      </Modal>

      <Modal visible={checkoutOpen && !!checkoutKey} animationType="slide" onRequestClose={() => { if (!checkoutSaving) closeCheckout(); }}>
        <View style={[styles.modalRoot, { paddingTop: Math.max(insets.top, spacing.md) }]}>
          {checkoutNode}
        </View>
      </Modal>

      <Modal visible={scanOpen} animationType="slide" onRequestClose={() => setScanOpen(false)}>
        <View style={[styles.modalRoot, { paddingTop: Math.max(insets.top, spacing.md) }]}>
          <View style={styles.modalHeader}>
            <Button label="إغلاق" icon="x" onPress={() => setScanOpen(false)} tone="quiet" />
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
            {scanError ? <ErrorBanner message={scanError} /> : null}
            <View style={styles.scanHintRow}>
              <Icon name={scanNote ? "circle-check" : "scan-barcode"} size={20} color={scanNote ? colors.green : colors.text} />
              <AppText style={[styles.scanHint, scanNote ? styles.scanHintDone : null]}>
                {scanNote ?? "وجّه الكاميرا نحو الباركود"}
              </AppText>
            </View>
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
              <Button label="تأكيد" icon="check" onPress={confirmImei} loading={imeiBusy} />
              <Button label="إلغاء" icon="x" onPress={() => setImeiPrompt(null)} tone="quiet" />
            </View>
          </Card>
        </View>
      </Modal>
    </View>
  );
}

function CartLine({
  item,
  ctx,
  onQty,
  onRemove,
}: {
  item: CartItem;
  ctx: ImageContext | null;
  onQty: (key: string, qty: number) => void;
  onRemove: (key: string) => void;
}) {
  const [text, setText] = useState(String(item.qty));
  const [over, setOver] = useState(false);

  useEffect(() => {
    setText(String(item.qty));
  }, [item.qty]);

  const step = (delta: number) => {
    setOver(delta > 0 && item.qty >= item.stock);
    onQty(item.key, item.qty + delta);
  };

  const onChange = (value: string) => {
    const digits = normalizeDigits(value).replace(/\D/g, "");
    setText(digits);
    const parsed = parseQtyInput(value);
    if (parsed === null) {
      setOver(false);
      return;
    }
    setOver(parsed > item.stock);
    onQty(item.key, parsed);
  };

  return (
    <View style={styles.line}>
      <View style={styles.lineTop}>
        <Thumb
          ctx={ctx}
          productId={item.kind === "product" ? item.productId : null}
          hasImage={item.kind === "product" && !!item.thumbPath}
          fallbackIcon={item.kind === "phone" ? "smartphone" : "package"}
        />
        <View style={styles.lineBody}>
          <AppText style={styles.lineTitle} numberOfLines={2}>{item.name}</AppText>
          <View style={styles.metaRow}>
            <Icon name="tag" size={13} color={colors.muted} />
            <AppText style={styles.lineSub}>{formatEGP(item.price)}</AppText>
            {item.kind === "product" ? (
              <>
                <Icon name="boxes" size={13} color={colors.muted} />
                <AppText style={styles.lineSub}>{item.stock}</AppText>
              </>
            ) : (
              <>
                <Icon name="qr-code" size={13} color={colors.muted} />
                <AppText style={styles.lineSub} numberOfLines={1}>{item.imei}</AppText>
              </>
            )}
          </View>
        </View>
        <Pressable
          style={styles.removeBtn}
          onPress={() => onRemove(item.key)}
          accessibilityRole="button"
          accessibilityLabel="حذف الصنف"
          hitSlop={6}
        >
          <Icon name="trash-2" size={17} color={colors.red} />
        </Pressable>
      </View>
      <View style={styles.lineBottom}>
        {item.kind === "product" ? (
          <View style={styles.qtyBox}>
            <Pressable style={styles.qtyBtn} onPress={() => step(-1)} accessibilityRole="button" accessibilityLabel="إنقاص الكمية">
              <Icon name="minus" size={18} color={colors.brandDark} />
            </Pressable>
            <TextInput
              style={styles.qtyInput}
              value={text}
              onChangeText={onChange}
              onBlur={() => setText(String(item.qty))}
              keyboardType="number-pad"
              selectTextOnFocus
              textAlign="center"
              maxLength={6}
              accessibilityLabel="الكمية"
            />
            <Pressable style={styles.qtyBtn} onPress={() => step(1)} accessibilityRole="button" accessibilityLabel="زيادة الكمية">
              <Icon name="plus" size={18} color={colors.brandDark} />
            </Pressable>
          </View>
        ) : (
          <AppText style={styles.phoneQty}>الكمية: 1</AppText>
        )}
        <AppText style={styles.lineTotal}>{formatEGP(item.price * item.qty)}</AppText>
      </View>
      {over ? (
        <View style={styles.overRow}>
          <Icon name="triangle-alert" size={14} color={colors.amber} />
          <AppText style={styles.overText}>المتاح في المخزون {item.stock} فقط، تم ضبط الكمية.</AppText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  flex: { flex: 1 },
  scrollContent: { padding: spacing.lg, paddingBottom: spacing.xxl },
  column: { width: "100%", maxWidth: 720, alignSelf: "center", gap: spacing.md },
  sectionLabel: { color: colors.navy, fontSize: 14, fontWeight: "700" },
  kindRow: { flexDirection: "row", gap: spacing.sm },
  kindBtn: {
    flex: 1,
    height: controlHeight.buttonDense,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    backgroundColor: colors.white,
  },
  kindBtnActive: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  kindText: { color: colors.muted, fontSize: 13, fontWeight: "700" },
  kindTextActive: { color: colors.brandDark },
  searchRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  searchBox: {
    flex: 1,
    height: controlHeight.buttonDense,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    backgroundColor: colors.white,
    paddingHorizontal: spacing.md,
  },
  searchInput: { flex: 1, color: colors.text, fontSize: 14, paddingVertical: 0 },
  scanBtn: {
    width: controlHeight.buttonDense,
    height: controlHeight.buttonDense,
    borderRadius: 12,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  results: { gap: spacing.sm },
  result: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    borderRadius: 12,
    backgroundColor: colors.white,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 60,
  },
  resultOut: { opacity: 0.55 },
  resultBody: { flex: 1, gap: 2 },
  resultTitle: { color: colors.text, fontSize: 14, fontWeight: "700" },
  resultSub: { color: colors.muted, fontSize: 12 },
  thumb: { width: 44, height: 44, borderRadius: 10, backgroundColor: colors.brandSoft },
  thumbFallback: { alignItems: "center", justifyContent: "center" },
  outBadge: { flexDirection: "row", alignItems: "center", gap: 4 },
  outText: { color: colors.red, fontSize: 12, fontWeight: "700" },
  addPill: {
    width: 34,
    height: 34,
    borderRadius: radii.sm + 2,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  itemsHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  clearBtn: { flexDirection: "row", alignItems: "center", gap: 4 },
  clearText: { color: colors.red, fontSize: 13, fontWeight: "700" },
  emptyCart: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.lg },
  emptyCartText: { color: colors.muted, fontSize: 14, fontWeight: "600" },
  lines: { gap: spacing.sm },
  line: {
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    borderRadius: 12,
    backgroundColor: colors.white,
    padding: spacing.md,
  },
  lineTop: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  lineBody: { flex: 1, gap: 4 },
  lineTitle: { color: colors.text, fontSize: 14, fontWeight: "700" },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  lineSub: { color: colors.muted, fontSize: 12, marginEnd: spacing.sm },
  removeBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.redSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  lineBottom: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  qtyBox: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  qtyBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  qtyInput: {
    width: 64,
    height: 38,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 10,
    backgroundColor: colors.white,
    color: colors.text,
    fontSize: 15,
    fontWeight: "700",
    paddingVertical: 0,
  },
  phoneQty: { color: colors.muted, fontSize: 13, fontWeight: "600" },
  lineTotal: { color: colors.navy, fontSize: 15, fontWeight: "800" },
  overRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  overText: { flex: 1, color: colors.amber, fontSize: 12, fontWeight: "700" },
  totalRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  totalLabel: { color: colors.text, fontSize: 14, fontWeight: "600" },
  totalValue: { color: colors.navy, fontSize: 16, fontWeight: "800" },
  totalValueSm: { color: colors.text, fontSize: 14, fontWeight: "700" },
  divider: { height: 1, backgroundColor: colors.lineSoft },
  finalLabelRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  finalLabel: { color: colors.brandDark, fontSize: 16, fontWeight: "800" },
  finalValue: { color: colors.brandDark, fontSize: 18, fontWeight: "800" },
  debtText: { color: colors.red },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: colors.surface,
  },
  modalRoot: { flex: 1, backgroundColor: colors.surface },
  modalHeader: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, alignItems: "flex-start" },
  modalBody: { flex: 1, padding: spacing.md, gap: spacing.sm },
  camera: { flex: 1 },
  scanHintBox: { padding: spacing.lg, gap: spacing.sm },
  scanHintRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  scanHint: { textAlign: "center", color: colors.text, fontSize: 15, fontWeight: "600" },
  scanHintDone: { color: colors.green },
  imeiOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.35)",
    justifyContent: "center",
    padding: spacing.xl,
  },
  actionsRow: { flexDirection: "row", gap: spacing.sm },
});
