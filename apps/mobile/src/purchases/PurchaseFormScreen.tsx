import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { computeInvoiceTotals, formatEGP } from "@cashier/shared";
import { Icon } from "../components/Icon";
import { BarcodeScannerModal, useBarcodeScanner } from "../components/BarcodeScanner";
import {
  AppBar,
  AppText,
  BottomSheet,
  Button,
  Card,
  ErrorBanner,
  Field,
  LoadingState,
} from "../components/ui";
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { useFeedback } from "../ui/FeedbackProvider";
import { DeviceModelPicker } from "../components/DeviceModelPicker";
import { applyCatalogTextInput, suggestionBrandModel, type CatalogSuggestion } from "../catalog/logic";
import { invalidateCache } from "../lib/memoryCache";
import { api, ApiError, type PaymentMethod, type PurchaseCreateResponse, type UploadFile } from "../lib/api";
import { FORBIDDEN_SCREEN_MESSAGE } from "../lib/errors";
import { useAuth } from "../state/AuthProvider";
import { usePermissions } from "../state/PermissionsProvider";
import { normalizeCode } from "../sales/scanMatch";
import { shouldAcceptBarcodeScan } from "../sales/barcode";
import { parseAmountInput, piastersToInput } from "../sales/amountInput";
import { colors, contentBottomPadding, controlHeight, layout, radii, spacing, typeScale } from "../theme";
import {
  applyServerFieldErrors,
  buildPurchasePayload,
  buildPurchasePayments,
  collectPurchaseErrors,
  compareSavedPurchase,
  emptyPhoneLine,
  emptyProductLine,
  initialPurchaseFormValues,
  isDuplicatePurchaseRequestError,
  makeIdempotencyKey,
  mergePhoneImagesByImei,
  normalizeEgPhone,
  normalizeImeiInput,
  normalizeSellerPhoneInput,
  preparePurchaseSubmit,
  sellerLookupShouldApply,
  shouldShowDrawerLowWarning,
  type CategoryOption,
  type PayRow,
  type PhoneLine,
  type ProductLine,
  type PurchaseErrorIssue,
  type PurchaseFormErrors,
  type PurchaseFormValues,
} from "./purchaseForm";
import {
  filterSupplierOptions,
  normalizeSupplierListResponse,
  normalizeSupplierSearch,
  toSupplierOption,
  type SupplierOption,
} from "../suppliers/logic";

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_PHONE_IMAGES = 5;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function imageMime(asset: ImagePicker.ImagePickerAsset): string | null {
  const mime = asset.mimeType?.toLowerCase();
  if (mime === "image/jpg") return "image/jpeg";
  if (mime && ALLOWED_IMAGE_TYPES.has(mime)) return mime;
  const name = (asset.fileName ?? asset.uri).toLowerCase().split("?")[0] ?? "";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".webp")) return "image/webp";
  return null;
}
function extensionFor(mime: string): string {
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  return "jpg";
}
function toUpload(asset: ImagePicker.ImagePickerAsset, prefix: string, idx: number): UploadFile | null {
  const mime = imageMime(asset);
  if (!mime) return null;
  return { uri: asset.uri, name: asset.fileName || `${prefix}-${idx + 1}.${extensionFor(mime)}`, type: mime };
}

function makePayRow(account = ""): PayRow {
  return { id: `p_${Date.now()}_${Math.random().toString(16).slice(2)}`, account, amount: null };
}

export function PurchaseFormScreen({
  onCancel,
  onSaved,
}: {
  onCancel: () => void;
  onSaved: (saved: PurchaseCreateResponse) => void;
}) {
  useHideTabBar(true);
  const insets = useSafeAreaInsets();
  const { confirm: confirmDialog } = useFeedback();
  const { handleError } = useAuth();
  const { can, isOwner } = usePermissions();
  const canSeeIndividuals = can("tab.purchases.individual");

  const requestIdRef = useRef(makeIdempotencyKey());
  const [values, setValues] = useState<PurchaseFormValues>(initialPurchaseFormValues);
  const [errors, setErrors] = useState<PurchaseFormErrors>({ productLines: [], phoneLines: [] });
  const [formError, setFormError] = useState<string | null>(null);
  const [errorIssues, setErrorIssues] = useState<PurchaseErrorIssue[]>([]);
  const [formWarning, setFormWarning] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedResult, setSavedResult] = useState<PurchaseCreateResponse | null>(null);
  const scrollRef = useRef<any>(null);
  const supplierNameRef = useRef<any>(null);
  const dateRef = useRef<any>(null);
  const sellerNameRef = useRef<any>(null);
  const paidNowRef = useRef<any>(null);
  const notesRef = useRef<any>(null);

  const [step, setStep] = useState<"items" | "checkout">("items");

  // suppliers
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [suppliersLoading, setSuppliersLoading] = useState(true);
  const [suppliersError, setSuppliersError] = useState<string | null>(null);
  const [supplierPickerOpen, setSupplierPickerOpen] = useState(false);
  const [supplierQuery, setSupplierQuery] = useState("");

  // categories
  const [categories, setCategories] = useState<CategoryOption[]>([]);

  // products search
  const [productSearch, setProductSearch] = useState("");
  const [productResults, setProductResults] = useState<Array<{ id: number; name: string; barcode?: string | null; sku?: string | null; sale_price?: number }>>([]);
  const [productSearching, setProductSearching] = useState(false);
  const productSearchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // payment methods
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [methodsLoading, setMethodsLoading] = useState(true);
  const [methodsError, setMethodsError] = useState<string | null>(null);
  const [payRows, setPayRows] = useState<PayRow[]>([makePayRow("")]);
  const [amountText, setAmountText] = useState<Record<string, string>>({});

  // settings (tax)
  const [taxSettings, setTaxSettings] = useState<{ enabled: boolean; rateBp: number } | null>(null);
  const [taxSettingsError, setTaxSettingsError] = useState<string | null>(null);

  // attachments (images only, max 10MB) - uploaded after save
  const [attachments, setAttachments] = useState<ImagePicker.ImagePickerAsset[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  // barcode scan for products
  const { open: scanOpen, setOpen: setScanOpen, permission, openScanner } = useBarcodeScanner();
  const [scanError, setScanError] = useState<string | null>(null);
  const lastScanRef = useRef<{ code: string; at: number } | null>(null);
  const [phoneScanTarget, setPhoneScanTarget] = useState<{ index: number; field: "imei" | "imei2" } | null>(null);

  const [phoneSheetId, setPhoneSheetId] = useState<string | null>(null);
  const [phoneModelSelectedLabel, setPhoneModelSelectedLabel] = useState<string | null>(null);
  const phoneSheetLine = values.phoneLines.find((l) => l.localId === phoneSheetId) ?? null;
  const phoneSheetIndex = values.phoneLines.findIndex((l) => l.localId === phoneSheetId);

  useEffect(() => {
    setPhoneModelSelectedLabel(null);
  }, [phoneSheetId]);

  // individual seller lookup
  const sellerLookupTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastLookupPhoneRef = useRef<string>("");

  // Load failure hides existing-supplier selection; real empty is handled separately.
  const suppliersFetchFailed = suppliersError !== null;
  const suppliersEmpty = !suppliersLoading && !suppliersFetchFailed && suppliers.length === 0;

  const isIndividual = values.source === "individual";
  const effectiveKind = isIndividual ? "phones" : values.kind;

  const dirty = useMemo(() => {
    const v = values;
    return (
      v.productLines.length > 0 ||
      v.phoneLines.length > 0 ||
      attachments.length > 0 ||
      v.supplier_id !== "" ||
      v.new_supplier_name.trim() !== "" ||
      v.new_supplier_phone.trim() !== "" ||
      v.seller_name.trim() !== "" ||
      v.seller_phone.trim() !== "" ||
      v.seller_national_id.trim() !== "" ||
      v.notes.trim() !== "" ||
      v.paid_now.trim() !== ""
    );
  }, [values, attachments.length]);

  const requestClose = useCallback(async () => {
    if (saving) return;
    if (savedResult) {
      onSaved(savedResult);
      return;
    }
    if (step === "checkout") {
      setStep("items");
      return;
    }
    if (!dirty) {
      onCancel();
      return;
    }
    const ok = await confirmDialog({
      title: "ترك الفاتورة",
      message: "فيه بيانات لم تُحفظ. هل تريد الخروج من الشاشة؟",
      confirmLabel: "خروج",
      cancelLabel: "البقاء",
      tone: "danger",
    });
    if (ok) onCancel();
  }, [confirmDialog, dirty, onCancel, onSaved, savedResult, saving, step]);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      requestClose();
      return true;
    });
    return () => sub.remove();
  }, [requestClose]);

  const setValue = useCallback(<K extends keyof PurchaseFormValues>(key: K, value: PurchaseFormValues[K]) => {
    setValues((cur) => ({ ...cur, [key]: value }));
    setFormError(null);
    setErrorIssues([]);
  }, []);

  const loadSuppliers = useCallback(async () => {
    setSuppliersLoading(true);
    setSuppliersError(null);
    try {
      const res = await api.listSuppliers({ status: "active" });
      const rows = normalizeSupplierListResponse(res);
      const opts = rows.map(toSupplierOption);
      setSuppliers(opts);
      setValues((cur) => {
        // If no existing suppliers, default to new-supplier entry (no selection possible).
        if (opts.length === 0 && !cur.new_supplier) {
          return { ...cur, new_supplier: true, supplier_id: "" };
        }
        return cur;
      });
    } catch (error) {
      const e = error as ApiError | null;
      if (e?.code === "FORBIDDEN") {
        setSuppliers([]);
        setSuppliersError("مش مسموح لك تشوف قائمة الموردين. تقدر تضيف مورد جديد يدويًا.");
      } else {
        setSuppliers([]);
        setSuppliersError("تعذّر تحميل قائمة الموردين. جرّب مرة تانية أو أضف مورد جديد يدويًا.");
      }
      setValues((cur) => ({ ...cur, new_supplier: true, supplier_id: "" }));
    } finally {
      setSuppliersLoading(false);
    }
  }, []);

  // Load suppliers
  useEffect(() => {
    void loadSuppliers();
  }, [loadSuppliers]);

  // Load categories (optional)
  useEffect(() => {
    let alive = true;
    void api
      .listCategories()
      .then((rows) => {
        if (!alive) return;
        setCategories(rows.filter((r) => r.is_active === 1 || r.is_active === true).map((r) => ({ id: r.id, name: r.name, is_active: r.is_active })));
      })
      .catch(() => {
        // optional; ignore
      });
    return () => { alive = false; };
  }, []);

  // Load payment methods
  useEffect(() => {
    let alive = true;
    setMethodsLoading(true);
    setMethodsError(null);
    void api
      .listPaymentMethods("shop")
      .then((list) => {
        if (!alive) return;
        const filtered = isOwner ? list : list.filter((m) => m.code !== "main");
        setMethods(filtered);
        setPayRows((prev) => {
          const first = prev[0];
          const firstMethod = filtered[0];
          if (prev.length === 1 && first && !first.account && firstMethod) {
            return [{ ...first, account: firstMethod.code }];
          }
          return prev;
        });
        setMethodsLoading(false);
      })
      .catch((error) => {
        if (!alive) return;
        // Fact 11: don't block form. If load fails (including 403), send paid_now without payments.
        const status = (error as { status?: number } | null)?.status;
        setMethods([]);
        setMethodsError(
          status === 403
            ? "تعذّر تحميل طرق الدفع. سيتم الدفع من درج المحل."
            : "تعذّر تحميل طرق الدفع. سيتم الدفع من درج المحل.",
        );
        setMethodsLoading(false);
      });
    return () => { alive = false; };
  }, [isOwner]);

  // Load settings (tax)
  useEffect(() => {
    let alive = true;
    void api
      .getSettings()
      .then((s) => {
        if (!alive) return;
        const enabled = s.tax_enabled === "1" || s.tax_enabled === "true";
        const rateBp = Number(s.tax_rate_bp || 0);
        setTaxSettings({ enabled, rateBp: Number.isFinite(rateBp) ? rateBp : 0 });
      })
      .catch((error) => {
        if (!alive) return;
        const status = (error as { status?: number } | null)?.status;
        if (status === 403) {
          setTaxSettings(null);
          setTaxSettingsError("الضريبة (إن وُجدت) تُحسب عند الحفظ");
          return;
        }
        setTaxSettings(null);
        setTaxSettingsError("الضريبة (إن وُجدت) تُحسب عند الحفظ");
      });
    return () => { alive = false; };
  }, []);

  // Product search (debounced)
  useEffect(() => {
    if (effectiveKind !== "products") return;
    if (productSearchTimer.current) clearTimeout(productSearchTimer.current);
    const q = productSearch.trim();
    if (!q) { setProductResults([]); return; }
    productSearchTimer.current = setTimeout(() => {
      setProductSearching(true);
      void api.listProducts({ search: q, page: 1, page_size: 20, active: "1" })
        .then((res) => setProductResults(res.items.map((p) => ({ id: p.id, name: p.name, barcode: p.barcode, sku: p.sku, sale_price: p.sale_price }))))
        .catch(() => setProductResults([]))
        .finally(() => setProductSearching(false));
    }, 250);
    return () => { if (productSearchTimer.current) clearTimeout(productSearchTimer.current); };
  }, [productSearch, effectiveKind]);

  // Seller lookup (debounce, on phone completion)
  useEffect(() => {
    if (!isIndividual) return;
    const phone = normalizeEgPhone(values.seller_phone);
    if (phone.length < 9) return;
    if (phone === lastLookupPhoneRef.current) return;
    if (sellerLookupTimer.current) clearTimeout(sellerLookupTimer.current);
    sellerLookupTimer.current = setTimeout(() => {
      lastLookupPhoneRef.current = phone;
      void api.lookupIndividualSeller(phone)
        .then((found) => {
          if (!found) return;
          setValues((cur) => {
            if (!sellerLookupShouldApply(cur.seller_name, cur.seller_national_id)) return cur;
            return {
              ...cur,
              seller_name: cur.seller_name.trim() ? cur.seller_name : (found.name ?? ""),
              seller_national_id: cur.seller_national_id.trim() ? cur.seller_national_id : (found.national_id ?? ""),
            };
          });
        })
        .catch(() => {
          // lookup failure must not block save
        });
    }, 400);
    return () => { if (sellerLookupTimer.current) clearTimeout(sellerLookupTimer.current); };
  }, [isIndividual, values.seller_phone]);

  // Force kind to phones when individual
  useEffect(() => {
    if (isIndividual) {
      setValues((cur) => {
        if (cur.kind === "phones" && cur.source === "individual") {
          // also force used condition on phone lines
          const fixed = cur.phoneLines.map((l) => (l.condition === "used" ? l : { ...l, condition: "used" as const }));
          if (fixed === cur.phoneLines) return cur;
          return { ...cur, phoneLines: fixed };
        }
        return { ...cur, kind: "phones", source: "individual", phoneLines: cur.phoneLines.map((l) => ({ ...l, condition: "used" as const })) };
      });
    }
  }, [isIndividual]);

  const totals = useMemo(() => {
    const lineTotals: number[] = [];
    if (effectiveKind === "products") {
      for (const line of values.productLines) {
        const qty = Number(line.qty);
        const cost = parseAmountInput(line.unit_cost).amount;
        if (Number.isSafeInteger(qty) && qty > 0 && typeof cost === "number" && cost > 0) lineTotals.push(qty * cost);
      }
    } else {
      for (const line of values.phoneLines) {
        const cost = parseAmountInput(line.unit_cost).amount;
        if (typeof cost === "number" && cost > 0) lineTotals.push(cost);
      }
    }
    if (lineTotals.length === 0) return null;
    if (!taxSettings) {
      const subtotal = lineTotals.reduce((a, b) => a + b, 0);
      return { subtotal, tax: 0, total: subtotal, unknownTax: true };
    }
    try {
      const t = computeInvoiceTotals(lineTotals, 0, { enabled: taxSettings.enabled, rateBp: taxSettings.rateBp });
      return { subtotal: t.subtotal, tax: t.tax, total: t.total, unknownTax: false };
    } catch {
      return null;
    }
  }, [effectiveKind, values.productLines, values.phoneLines, taxSettings]);

  // Keep paid_now default in sync for individual (locked = total). For supplier, don't overwrite user input.
  useEffect(() => {
    if (isIndividual && totals) {
      setValues((cur) => ({ ...cur, paid_now: piastersToInput(totals.total) }));
    }
  }, [isIndividual, totals]);

  // When supplier form and paid_now empty and totals appear, keep it empty meaning "total by default" in validator.
  // (No auto-set to avoid fighting user.)

  const setProductLine = useCallback((localId: string, patch: Partial<ProductLine>) => {
    setValues((cur) => ({ ...cur, productLines: cur.productLines.map((l) => (l.localId === localId ? { ...l, ...patch } : l)) }));
    setFormError(null);
    setErrorIssues([]);
  }, []);
  const removeProductLine = useCallback((localId: string) => {
    setValues((cur) => {
      const idx = cur.productLines.findIndex((l) => l.localId === localId);
      setErrors((prev) => ({
        ...prev,
        productLines: idx >= 0 ? prev.productLines.filter((_, i) => i !== idx) : prev.productLines,
      }));
      return { ...cur, productLines: cur.productLines.filter((l) => l.localId !== localId) };
    });
  }, []);
  const addExistingProduct = useCallback((p: { id: number; name: string }) => {
    setValues((cur) => {
      const existing = cur.productLines.find((l) => !l.isNew && l.product_id === p.id);
      if (existing) {
        return {
          ...cur,
          productLines: cur.productLines.map((l) =>
            l.localId === existing.localId ? { ...l, qty: String((Number(l.qty) || 0) + 1) } : l,
          ),
        };
      }
      return {
        ...cur,
        productLines: [
          ...cur.productLines,
          { ...emptyProductLine(false), product_id: p.id, product_name: p.name, name: p.name },
        ],
      };
    });
    setProductSearch("");
    setProductResults([]);
  }, []);
  const addNewProductLine = useCallback(() => {
    setValues((cur) => ({ ...cur, productLines: [...cur.productLines, emptyProductLine(true)] }));
  }, []);

  const setPhoneLine = useCallback((localId: string, patch: Partial<PhoneLine>) => {
    setValues((cur) => ({ ...cur, phoneLines: cur.phoneLines.map((l) => (l.localId === localId ? { ...l, ...patch } : l)) }));
    setFormError(null);
    setErrorIssues([]);
  }, []);
  const removePhoneLine = useCallback((localId: string) => {
    setValues((cur) => ({ ...cur, phoneLines: cur.phoneLines.filter((l) => l.localId !== localId) }));
    setPhoneSheetId((cur) => (cur === localId ? null : cur));
  }, []);
  const addPhoneLine = useCallback(() => {
    const line = emptyPhoneLine(values.source === "individual");
    setValues((cur) => ({ ...cur, phoneLines: [...cur.phoneLines, line] }));
    setPhoneSheetId(line.localId);
  }, [values.source]);

  const openPhoneLine = useCallback((localId: string) => {
    setPhoneSheetId(localId);
  }, []);

  const setPayRow = useCallback((id: string, patch: Partial<PayRow>) => {
    setPayRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }, []);
  const removePayRow = useCallback((id: string) => {
    setPayRows((prev) => {
      const next = prev.filter((r) => r.id !== id);
      return next.length > 0 ? next : [makePayRow(methods[0]?.code ?? "")];
    });
  }, [methods]);
  const addPayRow = useCallback(() => {
    setPayRows((prev) => [...prev, makePayRow(methods[0]?.code ?? "")]);
  }, [methods]);

  const onAmountChange = useCallback((id: string, raw: string) => {
    const parsed = parseAmountInput(raw);
    setAmountText((prev) => ({ ...prev, [id]: parsed.text }));
    setPayRow(id, { amount: parsed.amount });
  }, [setPayRow]);

  const pickAttachments = useCallback(async () => {
    setAttachmentError(null);
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { setAttachmentError("يلزم السماح بالصور لاختيار المرفقات"); return; }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.8,
      allowsMultipleSelection: true,
    });
    if (result.canceled) return;
    const valid: ImagePicker.ImagePickerAsset[] = [];
    for (const asset of result.assets) {
      const mime = imageMime(asset);
      if (!mime) { setAttachmentError("اختر صور JPG أو PNG أو WebP فقط"); continue; }
      if (asset.fileSize && asset.fileSize > MAX_ATTACHMENT_BYTES) { setAttachmentError("حجم المرفق يجب ألا يتجاوز 10 ميجابايت"); continue; }
      valid.push(asset);
    }
    if (valid.length > 0) setAttachments((cur) => [...cur, ...valid]);
  }, []);

  const removeAttachment = useCallback((index: number) => {
    setAttachments((cur) => cur.filter((_, i) => i !== index));
  }, []);

  const pickPhoneImages = useCallback(async (lineId: string, source: "library" | "camera") => {
    setFormError(null);
    const line = values.phoneLines.find((l) => l.localId === lineId);
    if (!line) return;
    const remaining = MAX_PHONE_IMAGES - line.images.length;
    if (remaining <= 0) { setFormError(`الحد الأقصى ${MAX_PHONE_IMAGES} صور للهاتف`); return; }
    const perm = source === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { setFormError(source === "camera" ? "يلزم السماح بالكاميرا" : "يلزم السماح بالصور"); return; }
    const result = source === "camera"
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.7 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.8, allowsMultipleSelection: true, selectionLimit: remaining });
    if (result.canceled) return;
    const valid: UploadFile[] = [];
    for (const asset of result.assets) {
      const upload = toUpload(asset, "phone", line.images.length + valid.length);
      if (!upload) { setFormError("اختر صور JPG أو PNG أو WebP"); continue; }
      if (asset.fileSize && asset.fileSize > 5 * 1024 * 1024) { setFormError("حجم صورة الهاتف يجب ألا يتجاوز 5 ميجابايت"); continue; }
      valid.push(upload);
    }
    if (valid.length > 0) {
      setPhoneLine(lineId, { images: [...line.images, ...valid].slice(0, MAX_PHONE_IMAGES) });
    }
  }, [setPhoneLine, values.phoneLines]);

  const removePhoneImage = useCallback((lineId: string, imageIndex: number) => {
    const line = values.phoneLines.find((l) => l.localId === lineId);
    if (!line) return;
    setPhoneLine(lineId, { images: line.images.filter((_, i) => i !== imageIndex) });
  }, [setPhoneLine, values.phoneLines]);

  const startPhoneScan = useCallback((index: number, field: "imei" | "imei2") => {
    setPhoneScanTarget({ index, field });
    setScanError(null);
    void openScanner().then((opened) => { if (!opened) setScanError("يلزم السماح بالكاميرا لمسح IMEI"); });
  }, [openScanner]);

  const confirmPhoneScan = useCallback((raw: string) => {
    if (!phoneScanTarget) return;
    const code = normalizeImeiInput(raw);
    if (!code) return;
    const line = values.phoneLines[phoneScanTarget.index];
    if (!line) return;
    // Local duplicate check
    const others = values.phoneLines.flatMap((l, i) => {
      const out: string[] = [];
      const a = normalizeImeiInput(l.imei); const b = normalizeImeiInput(l.imei2);
      if (!(i === phoneScanTarget.index && phoneScanTarget.field === "imei") && a) out.push(a);
      if (!(i === phoneScanTarget.index && phoneScanTarget.field === "imei2") && b) out.push(b);
      return out;
    });
    if (others.includes(code)) { setScanError("رقم IMEI مكرر في الفاتورة"); return; }
    if (phoneScanTarget.field === "imei2") {
      const imei1 = normalizeImeiInput(line.imei);
      if (code === imei1) { setScanError("IMEI2 لازم يختلف عن IMEI1"); return; }
    }
    if (phoneScanTarget.field === "imei") {
      const imei2 = normalizeImeiInput(line.imei2);
      if (imei2 && code === imei2) { setScanError("IMEI1 لازم يختلف عن IMEI2"); return; }
    }
    setPhoneLine(line.localId, { [phoneScanTarget.field]: code } as Partial<PhoneLine>);
    setScanError(null);
    setScanOpen(false);
  }, [phoneScanTarget, setPhoneLine, setScanOpen, values.phoneLines]);

  const onProductBarcodeScanned = useCallback((raw: string) => {
    const now = Date.now();
    const code = normalizeCode(raw);
    if (!code) return;
    if (!shouldAcceptBarcodeScan(lastScanRef.current, code, now)) return;
    lastScanRef.current = { code, at: now };
    // find exact barcode match in results or fetch
    setScanOpen(false);
    void (async () => {
      try {
        const res = await api.listProducts({ search: code, page: 1, page_size: 20, active: "1" });
        const exact = res.items.find((p) => (p.barcode ?? "").trim() === code);
        if (exact) {
          addExistingProduct({ id: exact.id, name: exact.name });
        } else {
          setProductSearch(code);
          setProductResults(res.items.map((p) => ({ id: p.id, name: p.name, barcode: p.barcode, sku: p.sku, sale_price: p.sale_price })));
          setFormError("ما لقيناش منتج بنفس الباركود. اختر من النتائج أو أضف منتج جديد.");
        }
      } catch {
        setFormError("تعذّر البحث عن المنتج بالباركود");
      }
    })();
  }, [addExistingProduct, setScanOpen]);

  const jumpToIssue = useCallback((issue: PurchaseErrorIssue) => {
    setStep(issue.step);
    if (issue.field === "phone_line" && typeof issue.lineIndex === "number") {
      const line = values.phoneLines[issue.lineIndex];
      if (line) setPhoneSheetId(line.localId);
    }
    setTimeout(() => {
      if (issue.field === "new_supplier_name") supplierNameRef.current?.focus?.();
      else if (issue.field === "supplier_id") (scrollRef.current as any)?.scrollTo?.({ y: 0, animated: true });
      else if (issue.field === "invoice_date") dateRef.current?.focus?.();
      else if (issue.field === "seller_name") sellerNameRef.current?.focus?.();
      else if (issue.field === "seller_phone") sellerNameRef.current?.focus?.();
      else if (issue.field === "seller_national_id") sellerNameRef.current?.focus?.();
      else if (issue.field === "paid_now") paidNowRef.current?.focus?.();
      else if (issue.field === "notes") notesRef.current?.focus?.();
      else (scrollRef.current as any)?.scrollTo?.({ y: 0, animated: true });
    }, 150);
  }, [values.phoneLines]);

  const showErrors = useCallback((errs: PurchaseFormErrors, fallback?: string) => {
    const issues = collectPurchaseErrors(errs);
    setErrors(errs);
    setErrorIssues(issues);
    setFormError(issues.length > 0 ? null : (fallback ?? "راجع الحقول"));
    const first = issues[0];
    if (first) {
      setStep(first.step);
      if (first.field === "phone_line" && typeof first.lineIndex === "number") {
        const line = values.phoneLines[first.lineIndex];
        if (line) setPhoneSheetId(line.localId);
      }
      setTimeout(() => {
        if (first.field === "new_supplier_name") supplierNameRef.current?.focus?.();
        else if (first.field === "invoice_date") dateRef.current?.focus?.();
        else if (first.field === "seller_name") sellerNameRef.current?.focus?.();
        else if (first.field === "paid_now") paidNowRef.current?.focus?.();
        else if (first.field === "notes") notesRef.current?.focus?.();
      }, 180);
    }
  }, [values.phoneLines]);

  const canProceed = effectiveKind === "products" ? values.productLines.length > 0 : values.phoneLines.length > 0;

  const goToCheckout = useCallback(() => {
    setFormError(null);
    setErrorIssues([]);
    if (!canProceed) {
      const errs: PurchaseFormErrors = { productLines: values.productLines.map(() => ({})), phoneLines: values.phoneLines.map(() => ({})), form: "أضف صنفًا واحدًا على الأقل" };
      showErrors(errs);
      return;
    }
    // Default paid_now to total for supplier when empty.
    if (!isIndividual && values.paid_now.trim() === "" && totals) {
      setValues((cur) => (cur.paid_now.trim() === "" ? { ...cur, paid_now: piastersToInput(totals.total) } : cur));
    }
    if (isIndividual && totals) {
      setValues((cur) => ({ ...cur, paid_now: piastersToInput(totals.total) }));
    }
    setStep("checkout");
  }, [canProceed, isIndividual, showErrors, totals, values.phoneLines, values.productLines]);

  const submit = useCallback(async () => {
    if (saving || savedResult) return;
    setFormError(null);
    setFormWarning(null);

    // Normalize paid_now: default to total when empty for supplier.
    const totalNow = totals?.total ?? 0;
    const valuesForSubmit: PurchaseFormValues = {
      ...values,
      paid_now: isIndividual
        ? (totals ? piastersToInput(totals.total) : values.paid_now)
        : (values.paid_now.trim() === "" && totals ? piastersToInput(totals.total) : values.paid_now),
      kind: effectiveKind,
    };

    const prepared = preparePurchaseSubmit({
      requestId: requestIdRef.current,
      values: valuesForSubmit,
      taxSettings,
      suppliersAvailable: !suppliersFetchFailed,
      paymentMethodsAvailable: !methodsError && methods.length > 0,
      isOwner,
      paymentRows: payRows,
      categories,
    });

    if (!prepared.ok) {
      showErrors(prepared.errors, prepared.errors.form ?? prepared.errors.payments ?? "راجع الحقول المظللة");
      return;
    }

    // clear errors
    setErrors({ productLines: valuesForSubmit.productLines.map(() => ({})), phoneLines: valuesForSubmit.phoneLines.map(() => ({})) });
    setErrorIssues([]);
    setFormError(null);

    setSaving(true);
    try {
      const saved = await api.createPurchase(prepared.payload);
      invalidateCache("purchases");
      invalidateCache("products");
      invalidateCache("phones");
      invalidateCache("suppliers");
      // Fact 7: compare saved vs expected
      const comparison = compareSavedPurchase(saved, prepared.expected);
      const warningFromSave = shouldShowDrawerLowWarning(saved);
      const warnings: string[] = [];
      if (comparison.mismatch && comparison.message) warnings.push(comparison.message);
      if (warningFromSave) warnings.push(warningFromSave);

      // Upload purchase attachments
      const failedUploads: string[] = [];
      for (let i = 0; i < attachments.length; i++) {
        const asset = attachments[i]!;
        const upload = toUpload(asset, "attachment", i);
        if (!upload) { failedUploads.push(asset.fileName ?? `مرفق ${i + 1}`); continue; }
        try {
          await api.uploadPurchaseAttachment(saved.id, upload);
        } catch {
          failedUploads.push(upload.name);
        }
      }

      // Upload phone images (match by IMEI from saved.items)
      if (effectiveKind === "phones") {
        const targets = mergePhoneImagesByImei(saved.items ?? [], valuesForSubmit.phoneLines);
        for (const target of targets) {
          try {
            await api.uploadPhoneImages(target.phoneId, target.images);
          } catch {
            failedUploads.push(...target.images.map((img) => img.name));
          }
        }
      }

      if (failedUploads.length > 0) {
        warnings.push(`تم حفظ الفاتورة، لكن تعذّر رفع بعض الملفات: ${failedUploads.join("، ")}`);
      }

      if (warnings.length > 0) {
        setFormWarning(warnings.join("\n"));
        setSavedResult(saved);
        setSaving(false);
        return;
      }

      setSaving(false);
      requestIdRef.current = makeIdempotencyKey(); // new form/session after success
      onSaved(saved);
    } catch (error) {
      setSaving(false);
      if (error instanceof ApiError) {
        if (error.code === "DUPLICATE_PURCHASE_REQUEST" || isDuplicatePurchaseRequestError(error)) {
          setFormError("الفاتورة ربما اتحفظت من محاولة سابقة. ابحث برقم الفاتورة أو حدّث القائمة قبل إعادة المحاولة.");
          // We keep same request_id? No - this means a different payload was used with same key; but task says treat as existing.
          // Keep request id same so a true retry is idempotent; user should refresh.
          return;
        }
        if (error.code === "DUPLICATE_SUPPLIER") {
          const next = { productLines: values.productLines.map(() => ({})), phoneLines: values.phoneLines.map(() => ({})), new_supplier_name: error.messageAr } as PurchaseFormErrors;
          showErrors(next, error.messageAr);
          return;
        }
        if (error.code === "DUPLICATE_IMEI") {
          const base = { productLines: values.productLines.map(() => ({})), phoneLines: values.phoneLines.map(() => ({})) } as PurchaseFormErrors;
          if (error.fields?.length) {
            showErrors(applyServerFieldErrors(base, error.fields), error.messageAr);
          } else {
            const details = error.details as { index?: number } | undefined;
            const idx = typeof details?.index === "number" ? details.index : null;
            if (idx !== null && idx >= 0 && base.phoneLines[idx]) {
              base.phoneLines[idx] = { imei: error.messageAr };
              showErrors(base, error.messageAr);
            } else {
              setErrorIssues([]);
              setFormError(error.messageAr);
            }
          }
          return;
        }
        if (error.code === "VALIDATION" && error.fields?.length) {
          const base = { productLines: values.productLines.map(() => ({})), phoneLines: values.phoneLines.map(() => ({})) } as PurchaseFormErrors;
          showErrors(applyServerFieldErrors(base, error.fields), "راجع الحقول المظللة");
          return;
        }
      }
      const view = await handleError(error);
      if (view.action !== "none") return;
      if (view.message !== FORBIDDEN_SCREEN_MESSAGE) setFormError(view.message);
    }
  }, [attachments, categories, effectiveKind, handleError, isIndividual, isOwner, methods.length, methodsError, onSaved, payRows, saving, savedResult, suppliersFetchFailed, taxSettings, totals, values]);


  const showSupplierPicker = !isIndividual && !suppliersFetchFailed && !suppliersEmpty;
  const selectedSupplierName = suppliers.find((s) => String(s.id) === values.supplier_id)?.name ?? "";

  const paidNowDisplay = isIndividual ? (totals ? formatEGP(totals.total) : "0.00 ج.م") : null;
  const paidNowPiasters = isIndividual
    ? (totals?.total ?? 0)
    : (values.paid_now.trim() === "" ? (totals?.total ?? 0) : (parseAmountInput(values.paid_now).amount ?? 0));
  const remainingDebt = totals ? Math.max(0, totals.total - paidNowPiasters) : Math.max(0, 0 - paidNowPiasters);

  const itemsCount = effectiveKind === "products" ? values.productLines.length : values.phoneLines.length;
  const subtotalLabel = totals ? formatEGP(totals.subtotal) : "0.00 ج.م";
  const totalLabel = totals ? formatEGP(totals.total) : "0.00 ج.م";

  const title = "فاتورة شراء جديدة";

  if (step === "checkout") {
    return (
      <View style={styles.root}>
        <AppBar title={title} onBack={requestClose} />
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <ScrollView
            ref={scrollRef}
            style={styles.flex}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.column}>
              {errorIssues.length > 0 ? (
                <View style={styles.errorSummary}>
                  <AppText style={styles.errorSummaryTitle}>راجع الأخطاء دي:</AppText>
                  {errorIssues.map((issue) => (
                    <Pressable key={issue.key} onPress={() => jumpToIssue(issue)} accessibilityRole="button" accessibilityLabel={issue.message} style={styles.errorSummaryRow}>
                      <AppText style={styles.errorSummaryText}>{`• ${issue.message}`}</AppText>
                    </Pressable>
                  ))}
                </View>
              ) : formError ? <ErrorBanner message={formError} /> : null}
              {formWarning ? <ErrorBanner message={formWarning} /> : null}

              <Card>
                <AppText style={styles.sectionLabel}>المدفوع الآن</AppText>
                {isIndividual ? (
                  <View style={styles.readonlyBox}>
                    <AppText style={styles.readonlyValue}>{paidNowDisplay ?? "0.00 ج.م"}</AppText>
                  </View>
                ) : (
                  <Field
                    label="المبلغ المدفوع الآن (ج.م)"
                    value={values.paid_now}
                    onChangeText={(t) => setValue("paid_now", t)}
                    keyboardType="decimal-pad"
                    placeholder={totals ? piastersToInput(totals.total) : "0"}
                    error={errors.paid_now}
                    inputRef={paidNowRef}
                  />
                )}
                <View style={styles.totalRow}>
                  <AppText style={styles.totalLabel}>الباقي على المحل</AppText>
                  <AppText style={[styles.totalValueSm, remainingDebt > 0 ? styles.debtText : null]}>{formatEGP(Math.max(0, remainingDebt))}</AppText>
                </View>
                <AppText style={styles.hintText}>{isIndividual ? "فرد: لازم الدفع كامل." : "المورد: ممكن تدفع أقل أو صفر، والباقي يبقى دين على المحل."}</AppText>
              </Card>

              <Card>
                <AppText style={styles.sectionLabel}>طرق الدفع</AppText>
                {methodsError ? <AppText style={styles.hintText}>{methodsError} الدفع هيتم من درج المحل.</AppText> : null}
                {!methodsError && methodsLoading ? <LoadingState label="جارٍ تحميل طرق الدفع..." /> : null}
                {!methodsError && !methodsLoading && paidNowPiasters > 0 ? (
                  <View style={styles.payBlock}>
                    {payRows.map((row, idx) => (
                      <View key={row.id} style={styles.payRow}>
                        <View style={styles.payMethodCol}>
                          <AppText style={styles.fieldLabel}>{`طريقة الدفع ${idx + 1}`}</AppText>
                          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.methodChips}>
                            {methods.map((m) => {
                              const selected = row.account === m.code;
                              return (
                                <Pressable
                                  key={m.code}
                                  style={[styles.methodChip, selected ? styles.methodChipActive : null]}
                                  onPress={() => setPayRow(row.id, { account: m.code })}
                                  accessibilityRole="button"
                                  accessibilityLabel={m.name}
                                  accessibilityState={{ selected }}
                                >
                                  <AppText style={[styles.methodChipText, selected ? styles.methodChipTextActive : null]}>{m.name}</AppText>
                                </Pressable>
                              );
                            })}
                          </ScrollView>
                        </View>
                        <View style={styles.payAmountCol}>
                          <Field
                            label="المبلغ (ج.م)"
                            value={amountText[row.id] ?? (row.amount !== null ? piastersToInput(row.amount) : "")}
                            onChangeText={(t) => onAmountChange(row.id, t)}
                            keyboardType="decimal-pad"
                            placeholder={idx === 0 && payRows.length === 1 ? (totals ? piastersToInput(paidNowPiasters) : "") : "0"}
                          />
                        </View>
                        {payRows.length > 1 ? (
                          <Pressable onPress={() => removePayRow(row.id)} accessibilityRole="button" accessibilityLabel="حذف طريقة الدفع" style={styles.payRemove}>
                            <Icon name="x" size={18} color={colors.muted} />
                          </Pressable>
                        ) : null}
                      </View>
                    ))}
                    {methods.length > 1 ? <Button label="إضافة طريقة دفع" tone="secondary" onPress={addPayRow} /> : null}
                    {errors.payments ? <AppText style={styles.errorText}>{errors.payments}</AppText> : null}
                  </View>
                ) : null}
                {paidNowPiasters <= 0 ? <AppText style={styles.hintText}>لن يتم تسجيل دفع نقدي الآن.</AppText> : null}
              </Card>

              <Card>
                <AppText style={styles.sectionLabel}>ملاحظات ومرفقات</AppText>
                <Field label="ملاحظات (اختياري)" value={values.notes} onChangeText={(t) => setValue("notes", t)} multiline error={errors.notes} inputRef={notesRef} />
                <AppText style={styles.hintText}>المرفقات صور فقط، وتُرفع بعد حفظ الفاتورة. الحد 10 ميجابايت لكل صورة.</AppText>
                <Button label="اختيار صور" tone="secondary" onPress={() => void pickAttachments()} />
                {attachmentError ? <AppText style={styles.errorText}>{attachmentError}</AppText> : null}
                {attachments.length > 0 ? (
                  <View style={styles.thumbRow}>
                    {attachments.map((asset, idx) => (
                      <View key={`${asset.uri}-${idx}`} style={styles.thumbWrap}>
                        <Image source={{ uri: asset.uri }} style={styles.thumb} />
                        <Pressable style={styles.thumbRemove} onPress={() => removeAttachment(idx)} accessibilityRole="button" accessibilityLabel="حذف المرفق">
                          <Icon name="x" size={14} color={colors.white} />
                        </Pressable>
                      </View>
                    ))}
                  </View>
                ) : null}
              </Card>

              <Card>
                <View style={styles.totalRow}>
                  <AppText style={styles.totalLabel}>الإجمالي المتوقع</AppText>
                  <AppText style={styles.totalValueSm}>{totalLabel}</AppText>
                </View>
                <View style={styles.divider} />
                <View style={styles.totalRow}>
                  <AppText style={styles.totalLabel}>المدفوع الآن</AppText>
                  <AppText style={styles.totalValueSm}>{formatEGP(Math.max(0, paidNowPiasters))}</AppText>
                </View>
                <View style={styles.totalRow}>
                  <AppText style={styles.totalLabel}>الباقي على المحل</AppText>
                  <AppText style={[styles.totalValueSm, remainingDebt > 0 ? styles.debtText : null]}>{formatEGP(Math.max(0, remainingDebt))}</AppText>
                </View>
                {taxSettingsError ? <AppText style={styles.hintText}>{taxSettingsError}</AppText> : null}
                {!taxSettingsError && totals && totals.tax > 0 ? (
                  <View style={styles.totalRow}><AppText style={styles.totalLabel}>الضريبة</AppText><AppText style={styles.totalValueSm}>{formatEGP(totals.tax)}</AppText></View>
                ) : null}
              </Card>

              {savedResult ? <Button label="متابعة" onPress={() => onSaved(savedResult)} /> : null}
            </View>
          </ScrollView>

          {!savedResult ? (
            <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
              <View style={styles.column}>
                <Button label={saving ? "جارٍ الحفظ..." : "حفظ الفاتورة"} onPress={() => void submit()} disabled={saving} />
              </View>
            </View>
          ) : null}
        </KeyboardAvoidingView>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <AppBar title={title} onBack={requestClose} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.column}>
            {errorIssues.length > 0 ? (
              <View style={styles.errorSummary}>
                <AppText style={styles.errorSummaryTitle}>راجع الأخطاء دي:</AppText>
                {errorIssues.map((issue) => (
                  <Pressable key={issue.key} onPress={() => jumpToIssue(issue)} accessibilityRole="button" accessibilityLabel={issue.message} style={styles.errorSummaryRow}>
                    <AppText style={styles.errorSummaryText}>{`• ${issue.message}`}</AppText>
                  </Pressable>
                ))}
              </View>
              ) : formError ? <ErrorBanner message={formError} /> : null}
            {formWarning ? <ErrorBanner message={formWarning} /> : null}

            <Card>
              <AppText style={styles.sectionLabel}>نوع الفاتورة</AppText>
              <View style={styles.kindRow}>
                {([
                  { key: "products" as const, label: "منتجات", icon: "package" },
                  { key: "phones" as const, label: "هواتف", icon: "smartphone" },
                ]).map((kind) => {
                  const active = effectiveKind === kind.key;
                  return (
                    <Pressable
                      key={kind.key}
                      style={[styles.kindBtn, active ? styles.kindBtnActive : null, isIndividual ? styles.segmentDisabled : null]}
                      disabled={isIndividual}
                      onPress={() => setValue("kind", kind.key)}
                      accessibilityRole="button"
                      accessibilityLabel={kind.label}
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
              <AppText style={styles.sectionLabel}>بيانات الفاتورة</AppText>
              <View style={styles.kindRow}>
                <Pressable
                  style={[styles.kindBtn, !isIndividual ? styles.kindBtnActive : null]}
                  onPress={() => setValues((cur) => ({ ...cur, source: "supplier" }))}
                  accessibilityRole="button"
                  accessibilityLabel="مورد"
                  accessibilityState={{ selected: !isIndividual }}
                >
                  <Icon name="truck" size={18} color={!isIndividual ? colors.brandDark : colors.muted} />
                  <AppText style={[styles.kindText, !isIndividual ? styles.kindTextActive : null]}>مورد</AppText>
                </Pressable>
                {canSeeIndividuals ? (
                  <Pressable
                    style={[styles.kindBtn, isIndividual ? styles.kindBtnActive : null]}
                    onPress={() => setValues((cur) => ({
                      ...cur,
                      source: "individual",
                      kind: "phones",
                      phoneLines: cur.phoneLines.map((l) => ({ ...l, condition: "used" as const })),
                    }))}
                    accessibilityRole="button"
                    accessibilityLabel="فرد"
                    accessibilityState={{ selected: isIndividual }}
                  >
                    <Icon name="user" size={18} color={isIndividual ? colors.brandDark : colors.muted} />
                    <AppText style={[styles.kindText, isIndividual ? styles.kindTextActive : null]}>فرد</AppText>
                  </Pressable>
                ) : null}
              </View>

              <Field
                label="تاريخ الفاتورة"
                value={values.invoice_date}
                onChangeText={(t) => setValue("invoice_date", t)}
                placeholder="YYYY-MM-DD"
                error={errors.invoice_date}
                inputRef={dateRef}
              />

              {!isIndividual ? (
                <View style={styles.block}>
                  {suppliersError ? (
                    <View style={styles.block}>
                      <ErrorBanner message={suppliersError} onPress={() => void loadSuppliers()} />
                      <Button label="إعادة المحاولة" tone="secondary" icon="refresh-cw" onPress={() => void loadSuppliers()} />
                    </View>
                  ) : null}

                  {suppliersEmpty ? (
                    <View style={styles.emptySupplierBox}>
                      <AppText style={styles.hintText}>لا يوجد موردين بعد. أضف مورد جديد.</AppText>
                      <Pressable
                        style={styles.inlineToggle}
                        onPress={() => setValues((cur) => ({ ...cur, new_supplier: true, supplier_id: "" }))}
                        accessibilityRole="button"
                        accessibilityLabel="إضافة مورد جديد"
                      >
                        <AppText style={styles.inlineToggleText}>إضافة مورد جديد</AppText>
                      </Pressable>
                    </View>
                  ) : null}

                  {showSupplierPicker ? (
                    <>
                      <Pressable style={styles.selector} onPress={() => { setSupplierQuery(""); setSupplierPickerOpen(true); }} accessibilityRole="button" accessibilityLabel="اختيار مورد">
                        <AppText style={selectedSupplierName ? styles.selectorValue : styles.selectorPlaceholder}>
                          {selectedSupplierName || "اختر المورد"}
                        </AppText>
                        <Icon name="chevron-down" size={18} color={colors.muted} />
                      </Pressable>
                      {errors.supplier_id ? <AppText style={styles.errorText}>{errors.supplier_id}</AppText> : null}
                      <Pressable
                        style={styles.inlineToggle}
                        onPress={() => setValues((cur) => ({ ...cur, new_supplier: !cur.new_supplier, supplier_id: "" }))}
                        accessibilityRole="button"
                        accessibilityLabel={values.new_supplier ? "اختيار مورد موجود" : "إضافة مورد جديد"}
                      >
                        <AppText style={styles.inlineToggleText}>{values.new_supplier ? "اختيار مورد موجود" : "إضافة مورد جديد"}</AppText>
                      </Pressable>
                    </>
                  ) : null}

                  {(values.new_supplier || suppliersFetchFailed || suppliersEmpty) ? (
                    <View style={styles.nestedBlock}>
                      <Field
                        label="اسم المورد الجديد"
                        value={values.new_supplier_name}
                        onChangeText={(t) => { setValue("new_supplier_name", t); if (errors.new_supplier_name) setErrors((e) => ({ ...e, new_supplier_name: undefined })); }}
                        placeholder="اسم المورد"
                        error={errors.new_supplier_name}
                        inputRef={supplierNameRef}
                      />
                      <Field
                        label="تليفون المورد (اختياري)"
                        value={values.new_supplier_phone}
                        onChangeText={(t) => setValue("new_supplier_phone", t)}
                        placeholder="01xxxxxxxxx"
                        keyboardType="phone-pad"
                        error={errors.new_supplier_phone}
                      />
                    </View>
                  ) : null}
                </View>
              ) : (
                <View style={styles.block}>
                  <Field label="اسم البائع" value={values.seller_name} onChangeText={(t) => setValue("seller_name", t)} placeholder="الاسم" error={errors.seller_name} inputRef={sellerNameRef} />
                  <Field label="رقم التليفون" value={values.seller_phone} onChangeText={(t) => setValue("seller_phone", normalizeSellerPhoneInput(t))} placeholder="01xxxxxxxxx" keyboardType="phone-pad" error={errors.seller_phone} />
                  <Field label="الرقم القومي" value={values.seller_national_id} onChangeText={(t) => setValue("seller_national_id", normalizeCode(t).replace(/\D/g, "").slice(0, 14))} placeholder="14 رقم" keyboardType="number-pad" error={errors.seller_national_id} />
                  <AppText style={styles.hintText}>لو الرقم موجود قبل كده، الاسم والرقم القومي هيتملوا تلقائيًا لو الحقول فاضية.</AppText>
                </View>
              )}
            </Card>

            {effectiveKind === "products" ? (
              <Card>
                <AppText style={styles.sectionLabel}>بحث عن منتج</AppText>
                <View style={styles.searchRow}>
                  <View style={styles.searchBox}>
                    <Icon name="search" size={18} color={colors.muted} />
                    <TextInput
                      style={styles.searchInput}
                      value={productSearch}
                      onChangeText={setProductSearch}
                      placeholder="اسم المنتج أو الباركود"
                      placeholderTextColor={colors.muted}
                      returnKeyType="search"
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                  </View>
                  <Pressable
                    style={styles.scanBtn}
                    onPress={() => { setPhoneScanTarget(null); void openScanner().then((ok) => { if (!ok) setFormError("يلزم السماح بالكاميرا"); }); }}
                    accessibilityRole="button"
                    accessibilityLabel="مسح باركود"
                  >
                    <Icon name="scan-barcode" size={22} color={colors.brandDark} />
                  </Pressable>
                  <Pressable
                    style={styles.scanBtn}
                    onPress={addNewProductLine}
                    accessibilityRole="button"
                    accessibilityLabel="منتج جديد"
                  >
                    <Icon name="plus" size={22} color={colors.brandDark} />
                  </Pressable>
                </View>
                {productSearching ? <LoadingState label="جارٍ البحث..." /> : null}
                {productResults.length > 0 ? (
                  <View style={styles.resultsBox}>
                    {productResults.slice(0, 8).map((p) => (
                      <Pressable key={p.id} style={styles.resultRow} onPress={() => addExistingProduct(p)} accessibilityRole="button" accessibilityLabel={`إضافة ${p.name}`}>
                        <AppText style={styles.resultTitle} numberOfLines={1}>{p.name}</AppText>
                        <AppText style={styles.resultSub} numberOfLines={1}>{[p.barcode, p.sku].filter(Boolean).join(" · ") || "بدون كود"}</AppText>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </Card>
            ) : (
              <Card>
                <View style={styles.itemsHeader}>
                  <AppText style={styles.sectionLabel}>إضافة هاتف</AppText>
                  <Pressable style={styles.clearBtn} onPress={addPhoneLine} accessibilityRole="button" accessibilityLabel="إضافة هاتف">
                    <Icon name="plus" size={16} color={colors.brand} />
                    <AppText style={styles.addText}>إضافة هاتف</AppText>
                  </Pressable>
                </View>
                <AppText style={styles.hintText}>أضف بيانات كل هاتف في نموذج منفصل.</AppText>
              </Card>
            )}

            <Card>
              <AppText style={styles.sectionLabel}>الأصناف المضافة</AppText>
              {itemsCount === 0 ? (
                <View style={styles.emptyCart}>
                  <Icon name="shopping-cart" size={30} color={colors.muted} />
                  <AppText style={styles.emptyCartText}>أضف صنفًا واحدًا على الأقل</AppText>
                </View>
              ) : effectiveKind === "products" ? (
                <View style={styles.lines}>
                  {values.productLines.map((line, index) => {
                    const lineErr = errors.productLines[index] ?? {};
                    const qty = Number(line.qty) || 0;
                    const cost = parseAmountInput(line.unit_cost).amount ?? 0;
                    const lineTotal = qty > 0 && cost > 0 ? qty * cost : 0;
                    return (
                      <View key={line.localId} style={styles.line}>
                        <View style={styles.lineTop}>
                          <View style={styles.lineBody}>
                            <AppText style={styles.lineTitle} numberOfLines={2}>{line.isNew ? (line.name.trim() || `منتج جديد ${index + 1}`) : (line.product_name || line.name || `صنف ${index + 1}`)}</AppText>
                            <View style={styles.metaRow}>
                              <Icon name="tag" size={13} color={colors.muted} />
                              <AppText style={styles.lineSub}>{cost > 0 ? formatEGP(cost) : "التكلفة مطلوبة"}</AppText>
                            </View>
                            {line.isNew ? (
                              <View style={styles.block}>
                                <Field label="اسم المنتج" value={line.name} onChangeText={(t) => setProductLine(line.localId, { name: t })} error={lineErr.name} />
                                <View style={styles.kindRow}>
                                  <Pressable style={[styles.kindBtn, line.type === "accessory" ? styles.kindBtnActive : null]} onPress={() => setProductLine(line.localId, { type: "accessory" })} accessibilityRole="button" accessibilityLabel="إكسسوار" accessibilityState={{ selected: line.type === "accessory" }}>
                                    <AppText style={[styles.kindText, line.type === "accessory" ? styles.kindTextActive : null]}>إكسسوار</AppText>
                                  </Pressable>
                                  <Pressable style={[styles.kindBtn, line.type === "spare_part" ? styles.kindBtnActive : null]} onPress={() => setProductLine(line.localId, { type: "spare_part" })} accessibilityRole="button" accessibilityLabel="قطعة غيار" accessibilityState={{ selected: line.type === "spare_part" }}>
                                    <AppText style={[styles.kindText, line.type === "spare_part" ? styles.kindTextActive : null]}>قطعة غيار</AppText>
                                  </Pressable>
                                </View>
                                <Field label="سعر البيع (ج.م)" value={line.sale_price} onChangeText={(t) => setProductLine(line.localId, { sale_price: t })} keyboardType="decimal-pad" error={lineErr.sale_price} />
                                <Field label="الباركود (اختياري)" value={line.barcode} onChangeText={(t) => setProductLine(line.localId, { barcode: t })} error={lineErr.barcode} />
                              </View>
                            ) : null}
                            {lineErr.product_id ? <AppText style={styles.errorText}>{lineErr.product_id}</AppText> : null}
                          </View>
                          <Pressable style={styles.removeBtn} onPress={() => removeProductLine(line.localId)} accessibilityRole="button" accessibilityLabel="حذف الصنف">
                            <Icon name="trash-2" size={17} color={colors.red} />
                          </Pressable>
                        </View>
                        <View style={styles.lineBottom}>
                          <View style={styles.qtyBox}>
                            <Pressable style={styles.qtyBtn} onPress={() => setProductLine(line.localId, { qty: String(Math.max(1, qty - 1)) })} accessibilityRole="button" accessibilityLabel="إنقاص الكمية">
                              <Icon name="minus" size={18} color={colors.brandDark} />
                            </Pressable>
                            <TextInput
                              style={styles.qtyInput}
                              value={line.qty}
                              onChangeText={(t) => setProductLine(line.localId, { qty: t.replace(/\D/g, "") })}
                              keyboardType="number-pad"
                              selectTextOnFocus
                              textAlign="center"
                              maxLength={6}
                              accessibilityLabel="الكمية"
                            />
                            <Pressable style={styles.qtyBtn} onPress={() => setProductLine(line.localId, { qty: String(qty + 1) })} accessibilityRole="button" accessibilityLabel="زيادة الكمية">
                              <Icon name="plus" size={18} color={colors.brandDark} />
                            </Pressable>
                          </View>
                          <View style={styles.costWrap}>
                            <Field label="التكلفة (ج.م)" value={line.unit_cost} onChangeText={(t) => setProductLine(line.localId, { unit_cost: t })} keyboardType="decimal-pad" error={lineErr.unit_cost || lineErr.qty} />
                          </View>
                        </View>
                        <View style={styles.totalRow}>
                          <AppText style={styles.lineSub}>إجمالي السطر</AppText>
                          <AppText style={styles.lineTotal}>{formatEGP(lineTotal)}</AppText>
                        </View>
                      </View>
                    );
                  })}
                </View>
              ) : (
                <View style={styles.lines}>
                  {values.phoneLines.map((line, index) => {
                    const lineErr = errors.phoneLines[index] ?? {};
                    const cost = parseAmountInput(line.unit_cost).amount ?? 0;
                    const hasErr = Object.keys(lineErr).length > 0;
                    return (
                      <Pressable key={line.localId} style={styles.line} onPress={() => openPhoneLine(line.localId)} accessibilityRole="button" accessibilityLabel={`تعديل هاتف ${index + 1}`}>
                        <View style={styles.lineTop}>
                          <View style={styles.lineBody}>
                            <AppText style={styles.lineTitle} numberOfLines={1}>{[line.brand, line.model].filter((x) => x.trim()).join(" ") || `هاتف ${index + 1}`}</AppText>
                            <View style={styles.metaRow}>
                              <Icon name="scan-barcode" size={13} color={colors.muted} />
                              <AppText style={styles.lineSub} numberOfLines={1}>{line.imei ? normalizeImeiInput(line.imei) : "IMEI مطلوب"}</AppText>
                            </View>
                            {hasErr ? <AppText style={styles.errorText}>فيه بيانات ناقصة — اضغط للتعديل</AppText> : null}
                          </View>
                          <Pressable style={styles.removeBtn} onPress={() => removePhoneLine(line.localId)} accessibilityRole="button" accessibilityLabel="حذف الهاتف">
                            <Icon name="trash-2" size={17} color={colors.red} />
                          </Pressable>
                        </View>
                        <View style={styles.totalRow}>
                          <AppText style={styles.lineSub}>التكلفة</AppText>
                          <AppText style={styles.lineTotal}>{cost > 0 ? formatEGP(cost) : "0.00 ج.م"}</AppText>
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </Card>

            <Card>
              <View style={styles.totalRow}>
                <AppText style={styles.totalLabel}>الإجمالي قبل الضريبة</AppText>
                <AppText style={styles.totalValueSm}>{subtotalLabel}</AppText>
              </View>
              <View style={styles.divider} />
              <View style={styles.totalRow}>
                <View style={styles.finalLabelRow}>
                  <Icon name="receipt" size={18} color={colors.brandDark} />
                  <AppText style={styles.finalLabel}>الإجمالي المتوقع</AppText>
                </View>
                <AppText style={styles.finalValue}>{totalLabel}</AppText>
              </View>
              {taxSettingsError ? <AppText style={styles.hintText}>{taxSettingsError}</AppText> : null}
            </Card>
          </View>
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
          <View style={styles.column}>
            <Button label="متابعة للدفع" icon="banknote" onPress={goToCheckout} />
          </View>
        </View>
      </KeyboardAvoidingView>

      <BottomSheet visible={supplierPickerOpen} onClose={() => { setSupplierPickerOpen(false); setSupplierQuery(""); }} title="اختر المورد">
        {suppliers.length > 8 ? (
          <Field
            label="بحث عن مورد"
            value={supplierQuery}
            onChangeText={(t) => setSupplierQuery(normalizeSupplierSearch(t, 120))}
            placeholder="اسم المورد"
          />
        ) : null}
        {(() => {
          const filtered = filterSupplierOptions(suppliers, supplierQuery);
          if (suppliers.length === 0) {
            return <AppText style={styles.hintText}>لا يوجد موردين بعد. أضف مورد جديد.</AppText>;
          }
          if (filtered.length === 0) {
            return <AppText style={styles.hintText}>لا توجد نتائج مطابقة.</AppText>;
          }
          return filtered.map((s) => (
            <Pressable
              key={s.id}
              style={styles.pickRow}
              onPress={() => { setValues((cur) => ({ ...cur, supplier_id: String(s.id), new_supplier: false })); setSupplierPickerOpen(false); setSupplierQuery(""); }}
              accessibilityRole="button"
              accessibilityLabel={s.name}
            >
              <AppText style={styles.pickRowText}>{s.name}</AppText>
              {String(s.id) === values.supplier_id ? <Icon name="check" size={18} color={colors.brand} /> : null}
            </Pressable>
          ));
        })()}
        <Button label="مورد جديد" tone="secondary" onPress={() => { setValues((cur) => ({ ...cur, new_supplier: true, supplier_id: "" })); setSupplierPickerOpen(false); setSupplierQuery(""); }} />
      </BottomSheet>

      <BottomSheet visible={!!phoneSheetLine} onClose={() => setPhoneSheetId(null)} title={phoneSheetIndex >= 0 ? `هاتف ${phoneSheetIndex + 1}` : "هاتف"}>
        {phoneSheetLine ? (
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <View style={styles.block}>
              <Field label="العلامة التجارية" value={phoneSheetLine.brand} onChangeText={(t) => setPhoneLine(phoneSheetLine.localId, { brand: t })} error={errors.phoneLines[phoneSheetIndex]?.brand} />
              <DeviceModelPicker
                label="الموديل"
                value={phoneSheetLine.model}
                onChangeText={(t) => {
                  const next = applyCatalogTextInput(t, {
                    value: phoneSheetLine.model,
                    catalog_model_id: null,
                    selectedLabel: phoneModelSelectedLabel,
                  });
                  setPhoneModelSelectedLabel(next.selectedLabel);
                  setPhoneLine(phoneSheetLine.localId, { model: next.value });
                }}
                onPick={(item: CatalogSuggestion) => {
                  const bm = suggestionBrandModel(item);
                  setPhoneModelSelectedLabel(item.label);
                  setPhoneLine(phoneSheetLine.localId, { brand: bm.brand || phoneSheetLine.brand, model: bm.model || item.label });
                }}
                error={errors.phoneLines[phoneSheetIndex]?.model}
                selectedLabel={phoneModelSelectedLabel}
              />
              <Field label="السعة (اختياري)" value={phoneSheetLine.storage} onChangeText={(t) => setPhoneLine(phoneSheetLine.localId, { storage: t })} error={errors.phoneLines[phoneSheetIndex]?.storage} />
              <Field label="اللون (اختياري)" value={phoneSheetLine.color} onChangeText={(t) => setPhoneLine(phoneSheetLine.localId, { color: t })} error={errors.phoneLines[phoneSheetIndex]?.color} />
              <View style={styles.imeiRow}>
                <View style={styles.imeiField}>
                  <Field label="IMEI 1" value={phoneSheetLine.imei} onChangeText={(t) => setPhoneLine(phoneSheetLine.localId, { imei: normalizeImeiInput(t) })} keyboardType="number-pad" error={errors.phoneLines[phoneSheetIndex]?.imei} />
                </View>
                <Pressable onPress={() => startPhoneScan(phoneSheetIndex, "imei")} accessibilityRole="button" accessibilityLabel="مسح IMEI" style={styles.scanBtnSmall}>
                  <Icon name="scan-barcode" size={20} color={colors.brand} />
                </Pressable>
              </View>
              <View style={styles.imeiRow}>
                <View style={styles.imeiField}>
                  <Field label="IMEI 2 (اختياري)" value={phoneSheetLine.imei2} onChangeText={(t) => setPhoneLine(phoneSheetLine.localId, { imei2: normalizeImeiInput(t) })} keyboardType="number-pad" error={errors.phoneLines[phoneSheetIndex]?.imei2} />
                </View>
                <Pressable onPress={() => startPhoneScan(phoneSheetIndex, "imei2")} accessibilityRole="button" accessibilityLabel="مسح IMEI 2" style={styles.scanBtnSmall}>
                  <Icon name="scan-barcode" size={20} color={colors.brand} />
                </Pressable>
              </View>
              <Field label="السيريال (اختياري)" value={phoneSheetLine.serial} onChangeText={(t) => setPhoneLine(phoneSheetLine.localId, { serial: t })} error={errors.phoneLines[phoneSheetIndex]?.serial} />
              <AppText style={styles.fieldLabel}>الحالة</AppText>
              <View style={styles.kindRow}>
                <Pressable style={[styles.kindBtn, phoneSheetLine.condition === "new" ? styles.kindBtnActive : null, isIndividual ? styles.segmentDisabled : null]} disabled={isIndividual} onPress={() => setPhoneLine(phoneSheetLine.localId, { condition: "new" })} accessibilityRole="button" accessibilityLabel="جديد" accessibilityState={{ selected: phoneSheetLine.condition === "new" }}>
                  <AppText style={[styles.kindText, phoneSheetLine.condition === "new" ? styles.kindTextActive : null]}>جديد</AppText>
                </Pressable>
                <Pressable style={[styles.kindBtn, phoneSheetLine.condition === "used" ? styles.kindBtnActive : null]} onPress={() => setPhoneLine(phoneSheetLine.localId, { condition: "used" })} accessibilityRole="button" accessibilityLabel="مستعمل" accessibilityState={{ selected: phoneSheetLine.condition === "used" }}>
                  <AppText style={[styles.kindText, phoneSheetLine.condition === "used" ? styles.kindTextActive : null]}>مستعمل</AppText>
                </Pressable>
              </View>
              {phoneSheetLine.condition === "used" ? (
                <Field label="ملاحظات الحالة (مطلوبة)" value={phoneSheetLine.condition_notes} onChangeText={(t) => setPhoneLine(phoneSheetLine.localId, { condition_notes: t })} error={errors.phoneLines[phoneSheetIndex]?.condition_notes} multiline />
              ) : null}
              <Field label="سعر الشراء (ج.م)" value={phoneSheetLine.unit_cost} onChangeText={(t) => setPhoneLine(phoneSheetLine.localId, { unit_cost: t })} keyboardType="decimal-pad" error={errors.phoneLines[phoneSheetIndex]?.unit_cost} />
              <Field label="سعر البيع (ج.م)" value={phoneSheetLine.sale_price} onChangeText={(t) => setPhoneLine(phoneSheetLine.localId, { sale_price: t })} keyboardType="decimal-pad" error={errors.phoneLines[phoneSheetIndex]?.sale_price} />
              {phoneSheetLine.condition === "used" ? (
                <Field label="الحد الأدنى للبيع (ج.م)" value={phoneSheetLine.min_sale_price} onChangeText={(t) => setPhoneLine(phoneSheetLine.localId, { min_sale_price: t })} keyboardType="decimal-pad" error={errors.phoneLines[phoneSheetIndex]?.min_sale_price} />
              ) : null}
              <View style={styles.attachRow}>
                <AppText style={styles.fieldLabel}>صور الهاتف (اختياري)</AppText>
                <View style={styles.rowActions}>
                  <Button label="صورة" tone="secondary" onPress={() => void pickPhoneImages(phoneSheetLine.localId, "library")} />
                  <Button label="كاميرا" tone="secondary" onPress={() => void pickPhoneImages(phoneSheetLine.localId, "camera")} />
                </View>
                {errors.phoneLines[phoneSheetIndex]?.images ? <AppText style={styles.errorText}>{errors.phoneLines[phoneSheetIndex]?.images}</AppText> : null}
                {phoneSheetLine.images.length > 0 ? (
                  <View style={styles.thumbRow}>
                    {phoneSheetLine.images.map((img, imgIdx) => (
                      <View key={`${phoneSheetLine.localId}-img-${imgIdx}`} style={styles.thumbWrap}>
                        <Image source={{ uri: img.uri }} style={styles.thumb} />
                        <Pressable style={styles.thumbRemove} onPress={() => removePhoneImage(phoneSheetLine.localId, imgIdx)} accessibilityRole="button" accessibilityLabel="حذف الصورة">
                          <Icon name="x" size={14} color={colors.white} />
                        </Pressable>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
              <Button label="تم" onPress={() => setPhoneSheetId(null)} />
            </View>
          </ScrollView>
        ) : null}
      </BottomSheet>

      <BarcodeScannerModal
        visible={scanOpen}
        permissionGranted={permission?.granted === true}
        onClose={() => { setScanOpen(false); setPhoneScanTarget(null); setScanError(null); }}
        onScan={() => setScanError(null)}
        confirm
        onConfirm={(code) => {
          if (phoneScanTarget) {
            confirmPhoneScan(code);
          } else {
            onProductBarcodeScanned(code);
          }
        }}
        validateConfirm={(code) => {
          const normalized = normalizeCode(code);
          if (!normalized) return false;
          if (phoneScanTarget) return /^\d{14,15}$/.test(normalizeImeiInput(normalized));
          return normalized.length > 0;
        }}
        confirmInvalidText={phoneScanTarget ? "الكود الممسوح مش رقم IMEI صالح" : "الكود غير صالح"}
        error={scanOpen ? scanError : null}
        hint={phoneScanTarget ? "امسح رقم IMEI" : "وجّه الكاميرا نحو باركود المنتج"}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  flex: { flex: 1 },
  scrollContent: { padding: spacing.lg, paddingBottom: spacing.xxl },
  column: { width: "100%", maxWidth: 720, alignSelf: "center", gap: spacing.md },
  sectionLabel: { color: colors.navy, ...typeScale.body, fontWeight: "700" },
  kindRow: { flexDirection: "row", gap: spacing.sm },
  kindBtn: {
    flex: 1,
    minHeight: controlHeight.buttonDense,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    backgroundColor: colors.white,
    paddingHorizontal: spacing.sm,
  },
  kindBtnActive: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  segmentDisabled: { opacity: 0.5 },
  kindText: { color: colors.muted, ...typeScale.label },
  kindTextActive: { color: colors.brandDark },
  searchRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  searchBox: {
    flex: 1,
    minHeight: controlHeight.buttonDense,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    backgroundColor: colors.white,
    paddingHorizontal: spacing.md,
  },
  searchInput: { flex: 1, color: colors.text, ...typeScale.body, paddingVertical: 0, minHeight: 44 },
  scanBtn: {
    width: controlHeight.buttonDense,
    height: controlHeight.buttonDense,
    borderRadius: 12,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  scanBtnSmall: { width: 44, height: 48, borderRadius: radii.input, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, alignItems: "center", justifyContent: "center", marginBottom: 2 },
  block: { gap: spacing.sm },
  nestedBlock: { gap: spacing.sm, marginTop: spacing.xs },
  emptySupplierBox: { gap: spacing.sm },
  selector: {
    minHeight: 48,
    borderRadius: radii.input,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    paddingHorizontal: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  selectorValue: { color: colors.text, ...typeScale.body },
  selectorPlaceholder: { color: colors.muted, ...typeScale.body },
  inlineToggle: { alignSelf: "flex-start", paddingVertical: spacing.xs, minHeight: 44, justifyContent: "center" },
  inlineToggleText: { color: colors.brand, ...typeScale.label },
  hintText: { color: colors.muted, ...typeScale.caption },
  errorText: { color: colors.red, ...typeScale.caption },
  fieldLabel: { color: colors.text, ...typeScale.label },
  resultsBox: { borderWidth: 1, borderColor: colors.line, borderRadius: radii.card, backgroundColor: colors.white, overflow: "hidden" },
  resultRow: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.lineSoft, gap: 2, minHeight: 44, justifyContent: "center" },
  resultTitle: { color: colors.text, ...typeScale.label },
  resultSub: { color: colors.muted, ...typeScale.caption },
  itemsHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  clearBtn: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44 },
  addText: { color: colors.brand, ...typeScale.label },
  emptyCart: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.lg },
  emptyCartText: { color: colors.muted, ...typeScale.body, fontWeight: "600" },
  lines: { gap: 0 },
  line: { gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.lineSoft, backgroundColor: colors.white, paddingVertical: spacing.md },
  lineTop: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  lineBody: { flex: 1, gap: 4 },
  lineTitle: { color: colors.text, ...typeScale.body, fontWeight: "700" },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  lineSub: { color: colors.muted, ...typeScale.secondary, marginEnd: spacing.sm, flexShrink: 1 },
  removeBtn: { width: controlHeight.buttonDense, height: controlHeight.buttonDense, borderRadius: 10, backgroundColor: colors.redSoft, alignItems: "center", justifyContent: "center" },
  lineBottom: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.sm },
  qtyBox: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  qtyBtn: { width: controlHeight.buttonDense, height: controlHeight.buttonDense, borderRadius: 10, backgroundColor: colors.brandSoft, alignItems: "center", justifyContent: "center" },
  qtyInput: { width: 64, height: controlHeight.buttonDense, borderWidth: 1, borderColor: colors.line, borderRadius: 10, backgroundColor: colors.white, color: colors.text, ...typeScale.section, paddingVertical: 0 },
  costWrap: { flex: 1, minWidth: 120 },
  lineTotal: { color: colors.navy, ...typeScale.section },
  totalRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
  totalLabel: { color: colors.text, ...typeScale.body, fontWeight: "600" },
  totalValueSm: { color: colors.text, ...typeScale.body, fontWeight: "700" },
  divider: { height: 1, backgroundColor: colors.lineSoft },
  finalLabelRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  finalLabel: { color: colors.brandDark, ...typeScale.section },
  finalValue: { color: colors.brandDark, ...typeScale.title },
  debtText: { color: colors.red },
  footer: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.surface },
  payBlock: { gap: spacing.sm },
  payRow: { gap: spacing.sm, borderWidth: 1, borderColor: colors.lineSoft, borderRadius: radii.card, padding: spacing.sm, backgroundColor: colors.graySoft },
  payMethodCol: { gap: spacing.xs },
  payAmountCol: { },
  payRemove: { alignSelf: "flex-start", padding: spacing.xs, minHeight: 44, minWidth: 44, justifyContent: "center" },
  methodChips: { gap: spacing.xs, paddingVertical: spacing.xs },
  methodChip: { minHeight: 36, paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  methodChipActive: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  methodChipText: { color: colors.muted, ...typeScale.caption },
  methodChipTextActive: { color: colors.brandDark, fontWeight: "700" },
  attachRow: { gap: spacing.sm },
  thumbRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  thumbWrap: { width: 72, height: 72, borderRadius: 10, overflow: "hidden", backgroundColor: colors.graySoft },
  thumb: { width: 72, height: 72 },
  thumbRemove: { position: "absolute", top: 4, right: 4, width: 22, height: 22, borderRadius: 11, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center" },
  pickRow: { minHeight: 48, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.lineSoft, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  pickRowText: { color: colors.text, ...typeScale.body, flex: 1 },
  imeiRow: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
  imeiField: { flex: 1 },
  readonlyBox: { minHeight: 48, borderRadius: radii.input, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.graySoft, paddingHorizontal: spacing.md, justifyContent: "center" },
  readonlyValue: { color: colors.text, ...typeScale.body },
  rowActions: { flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" },
  errorSummary: { borderWidth: 1, borderColor: colors.red, backgroundColor: colors.redSoft, borderRadius: radii.card, padding: spacing.md, gap: spacing.xs },
  errorSummaryTitle: { color: colors.red, ...typeScale.label, fontWeight: "700" },
  errorSummaryRow: { minHeight: 44, justifyContent: "center" },
  errorSummaryText: { color: colors.red, ...typeScale.body },
});
