import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../components/Icon";
import { BarcodeScannerModal, useBarcodeScanner } from "../components/BarcodeScanner";
import {
  AppBar,
  AppText,
  BottomSheet,
  Button,
  ErrorBanner,
  Field,
  FilterChips,
  LoadingState,
} from "../components/ui";
import { api, ApiError, type CategoryListItem, type ProductProfileProduct } from "../lib/api";
import { FORBIDDEN_SCREEN_MESSAGE } from "../lib/errors";
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { useFeedback } from "../ui/FeedbackProvider";
import { invalidateCache } from "../lib/memoryCache";
import { normalizeCode } from "../sales/scanMatch";
import { useAuth } from "../state/AuthProvider";
import { usePermissions } from "../state/PermissionsProvider";
import {
  colors,
  contentBottomPadding,
  layout,
  spacing,
  typeScale,
} from "../theme";
import { ProductThumb, useImageContext } from "./ProductThumb";
import {
  PRODUCT_TYPE_OPTIONS,
  buildProductCreateBody,
  buildProductPatch,
  hasProductPatch,
  productFormIsDirty,
  productFormValues,
  serverFieldErrors,
  validateProductForm,
  type ProductFormErrors,
  type ProductFormField,
  type ProductFormValues,
} from "./productForm";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

/** Picks the real type from the file name when Android reports no MIME type. */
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

export function ProductFormScreen({
  product,
  onCancel,
  onSaved,
}: {
  product: ProductProfileProduct | null;
  onCancel: () => void;
  onSaved: (id: number, name: string) => void;
}) {
  useHideTabBar(true);
  const insets = useSafeAreaInsets();
  const { confirm: confirmDialog, toast } = useFeedback();
  const { handleError } = useAuth();
  const { can } = usePermissions();
  const canViewCost = can("view.cost");
  const imageCtx = useImageContext();
  const editing = product !== null;

  const initialValues = useMemo(() => productFormValues(product), [product]);
  const [values, setValues] = useState<ProductFormValues>(initialValues);
  const [errors, setErrors] = useState<ProductFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [categories, setCategories] = useState<CategoryListItem[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categoriesError, setCategoriesError] = useState<string | null>(null);
  const [categoryOpen, setCategoryOpen] = useState(false);

  const [imageAsset, setImageAsset] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [imageRemoved, setImageRemoved] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [imageNote, setImageNote] = useState<string | null>(null);
  const [deletingImage, setDeletingImage] = useState(false);

  const { open: scanOpen, setOpen: setScanOpen, permission, openScanner } = useBarcodeScanner();
  const [scanError, setScanError] = useState<string | null>(null);

  const setField = useCallback((field: ProductFormField, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setFormError(null);
  }, []);

  useEffect(() => {
    let alive = true;
    setCategoriesLoading(true);
    void api
      .listCategories()
      .then((rows) => {
        if (alive) setCategories(rows.filter((row) => row.is_active === 1 || row.is_active === true));
      })
      .catch(async (error) => {
        const view = await handleError(error);
        if (alive && view.message !== FORBIDDEN_SCREEN_MESSAGE) setCategoriesError(view.message);
      })
      .finally(() => {
        if (alive) setCategoriesLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [handleError]);

  const dirty = productFormIsDirty(values, initialValues) || imageAsset !== null;

  const requestClose = useCallback(async () => {
    if (saving) return;
    if (!dirty) {
      onCancel();
      return;
    }
    const ok = await confirmDialog({
      title: "ترك التعديلات",
      message: "فيه بيانات لم تُحفظ. هل تريد الخروج من الشاشة؟",
      confirmLabel: "خروج",
      cancelLabel: "البقاء",
      tone: "danger",
    });
    if (ok) onCancel();
  }, [confirmDialog, dirty, onCancel, saving]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      requestClose();
      return true;
    });
    return () => subscription.remove();
  }, [requestClose]);

  const pickImage = useCallback(
    async (source: "camera" | "library") => {
      setImageError(null);
      setImageNote(null);
      const permissionResult =
        source === "camera"
          ? await ImagePicker.requestCameraPermissionsAsync()
          : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permissionResult.granted) {
        setImageError(
          source === "camera"
            ? "يلزم السماح بالكاميرا لتصوير المنتج"
            : "يلزم السماح بالصور لاختيار صورة المنتج",
        );
        return;
      }
      const result =
        source === "camera"
          ? await ImagePicker.launchCameraAsync({
              mediaTypes: ["images"],
              quality: 0.6,
              allowsEditing: true,
              aspect: [1, 1],
            })
          : await ImagePicker.launchImageLibraryAsync({
              mediaTypes: ["images"],
              quality: 0.8,
              allowsEditing: true,
              aspect: [1, 1],
            });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset) return;
      if (!imageMime(asset)) {
        setImageError("اختر صورة JPG أو PNG أو WebP");
        return;
      }
      if (asset.fileSize && asset.fileSize > MAX_IMAGE_BYTES) {
        setImageError("حجم الصورة يجب ألا يتجاوز 5 ميجابايت");
        return;
      }
      setImageAsset(asset);
      setImageRemoved(false);
      setImageNote(source === "camera" ? "تم تصوير صورة المنتج" : "تم اختيار صورة المنتج");
    },
    [],
  );

  const deleteImage = useCallback(async () => {
    if (!product) return;
    setDeletingImage(true);
    setImageError(null);
    setImageNote(null);
    try {
      await api.deleteProductImage(product.id);
      setImageAsset(null);
      setImageRemoved(true);
      setImageNote("تم حذف الصورة");
    } catch (error) {
      const view = await handleError(error);
      if (view.message !== FORBIDDEN_SCREEN_MESSAGE) setImageError(view.message);
    } finally {
      setDeletingImage(false);
    }
  }, [handleError, product]);

  const confirmDeleteImage = useCallback(async () => {
    if (!product) return;
    const ok = await confirmDialog({
      title: "حذف الصورة",
      message: "هل تريد حذف صورة المنتج؟",
      confirmLabel: "حذف",
      cancelLabel: "إلغاء",
      tone: "danger",
    });
    if (ok) await deleteImage();
  }, [confirmDialog, deleteImage, product]);

  const submit = useCallback(async () => {
    if (saving) return;
    setFormError(null);
    const validation = validateProductForm(values, { editing, canViewCost });
    setErrors(validation.errors);
    if (!validation.parsed) {
      setFormError("راجع الحقول المظللة بالأحمر");
      return;
    }
    const parsed = validation.parsed;
    setSaving(true);

    let savedId = product?.id;
    try {
      if (product) {
        const patch = buildProductPatch(parsed, product, canViewCost);
        if (hasProductPatch(patch)) await api.updateProduct(product.id, patch);
        savedId = product.id;
      } else {
        const created = await api.createProduct(buildProductCreateBody(parsed));
        savedId = created.id;
      }
      invalidateCache("products");
    } catch (error) {
      setSaving(false);
      if (error instanceof ApiError && error.fields?.length)
        setErrors(serverFieldErrors(error.fields));
      const view = await handleError(error);
      if (view.action !== "none") return;
      if (view.message !== FORBIDDEN_SCREEN_MESSAGE) setFormError(view.message);
      return;
    }

    let imageFailed = false;
    if (imageAsset && savedId) {
      const mime = imageMime(imageAsset) ?? "image/jpeg";
      try {
        await api.uploadProductImage(savedId, {
          uri: imageAsset.uri,
          name: imageAsset.fileName || `product-${savedId}.${extensionFor(mime)}`,
          type: mime,
        });
        invalidateCache("products");
      } catch {
        imageFailed = true;
      }
    }

    setSaving(false);
    if (imageFailed) {
      toast({ message: "تم حفظ المنتج، لكن تعذّر رفع الصورة. افتح تعديل المنتج لرفع الصورة من جديد.", tone: "warning" });
      onSaved(savedId!, parsed.name);
      return;
    }
    onSaved(savedId!, parsed.name);
  }, [canViewCost, editing, handleError, imageAsset, onSaved, product, saving, values]);

  const hasErrors = Object.values(errors).some(Boolean);
  const selectedCategory = categories.find((category) => String(category.id) === values.category_id);

  return (
    <View style={styles.root}>
      <AppBar
        title={editing ? "تعديل المنتج" : "إضافة منتج"}
        subtitle={editing ? product.name : "منتج جديد للمخزون"}
        onBack={requestClose}
      />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            styles.content,
            { paddingBottom: contentBottomPadding({ bottomInset: insets.bottom, stickyBarHeight: 64 }) },
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
        >
          {formError || hasErrors ? (
            <ErrorBanner message={formError ?? "راجع الحقول المظللة بالأحمر"} />
          ) : null}

          <Field
            label="اسم المنتج"
            value={values.name}
            onChangeText={(value) => setField("name", value)}
            placeholder="مثال: شاحن سريع 25 وات"
            error={errors.name}
          />

          <View style={styles.group}>
            <AppText style={styles.groupLabel}>النوع</AppText>
            <FilterChips
              items={PRODUCT_TYPE_OPTIONS.map((option) => ({ key: option.key, label: option.label }))}
              selected={values.type}
              onSelect={(key) => setField("type", key)}
            />
          </View>

          <View style={styles.group}>
            <AppText style={styles.groupLabel}>التصنيف</AppText>
            <Pressable
              style={styles.select}
              onPress={() => setCategoryOpen(true)}
              accessibilityRole="button"
              accessibilityLabel="اختيار التصنيف"
            >
              <AppText style={[styles.selectText, !values.category_id ? styles.selectPlaceholder : null]}>
                {selectedCategory?.name ?? (values.category_id ? "تصنيف غير نشط" : "بدون تصنيف")}
              </AppText>
              <Icon name="chevron-down" size={18} color={colors.muted} />
            </Pressable>
            {errors.category_id ? <AppText style={styles.fieldError}>{errors.category_id}</AppText> : null}
          </View>

          <Field
            label="SKU"
            value={values.sku}
            onChangeText={(value) => setField("sku", value)}
            placeholder="كود المنتج الداخلي"
            error={errors.sku}
          />

          <View style={styles.barcodeRow}>
            <View style={styles.barcodeField}>
              <Field
                label="الباركود"
                value={values.barcode}
                onChangeText={(value) => setField("barcode", value)}
                placeholder="امسح أو اكتب الباركود"
                error={errors.barcode}
              />
            </View>
            <Pressable
              style={styles.scanBtn}
              onPress={() => {
                setScanError(null);
                void openScanner().then((opened) => {
                  if (!opened) setScanError("يلزم السماح بالكاميرا لمسح الباركود");
                });
              }}
              accessibilityRole="button"
              accessibilityLabel="مسح الباركود"
            >
              <Icon name="scan-barcode" size={20} color={colors.brandDark} />
            </Pressable>
          </View>
          <ErrorBanner message={scanError} />

          {canViewCost ? (
            <Field
              label="التكلفة بالجنيه"
              value={values.cost_price}
              onChangeText={(value) => setField("cost_price", value)}
              keyboardType="decimal-pad"
              error={errors.cost_price}
            />
          ) : null}

          <Field
            label="سعر البيع بالجنيه"
            value={values.sale_price}
            onChangeText={(value) => setField("sale_price", value)}
            keyboardType="decimal-pad"
            error={errors.sale_price}
          />

          {!editing ? (
            <View style={styles.group}>
              <Field
                label="الكمية الافتتاحية"
                value={values.opening_qty}
                onChangeText={(value) => setField("opening_qty", value)}
                keyboardType="number-pad"
                error={errors.opening_qty}
              />
              <AppText style={styles.help}>تُسجَّل كرصيد افتتاحي للمنتج الجديد بلا حركة نقدية.</AppText>
            </View>
          ) : null}

          <Field
            label="الحد الأدنى"
            value={values.min_qty}
            onChangeText={(value) => setField("min_qty", value)}
            keyboardType="number-pad"
            error={errors.min_qty}
          />

          <View style={styles.imageCard}>
            <View style={styles.imagePreview}>
              {imageAsset ? (
                <Image source={{ uri: imageAsset.uri }} style={styles.image} />
              ) : (
                <ProductThumb
                  ctx={imageCtx}
                  productId={product?.id ?? null}
                  hasImage={Boolean(product && !imageRemoved && (product.thumb_path || product.image_path))}
                  icon="package"
                  version={product?.image_path ?? product?.thumb_path}
                />
              )}
            </View>
            <View style={styles.imageBody}>
              <AppText style={styles.imageTitle}>صورة المنتج</AppText>
              <AppText style={styles.help}>JPG أو PNG أو WebP - بحد أقصى 5 ميجابايت</AppText>
              <View style={styles.imageActions}>
                <Button
                  label="اختيار صورة"
                  icon="image"
                  tone="secondary"
                  onPress={() => void pickImage("library")}
                />
                <Button
                  label="تصوير"
                  icon="camera"
                  tone="secondary"
                  onPress={() => void pickImage("camera")}
                />
              </View>
              {product && !imageRemoved && !imageAsset && (product.image_path || product.thumb_path) ? (
                <Button
                  label="حذف الصورة"
                  icon="trash-2"
                  tone="destructive"
                  loading={deletingImage}
                  onPress={confirmDeleteImage}
                />
              ) : null}
              <ErrorBanner message={imageError} />
              {imageNote ? <AppText style={styles.imageNote}>{imageNote}</AppText> : null}
            </View>
          </View>
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
          <View style={styles.footerInner}>
            <Button
              label={saving ? "جارٍ الحفظ…" : editing ? "حفظ التعديل" : "حفظ المنتج"}
              icon="save"
              tone="confirm"
              loading={saving}
              disabled={saving}
              onPress={() => void submit()}
            />
          </View>
        </View>
      </KeyboardAvoidingView>

      <BarcodeScannerModal
        visible={scanOpen}
        permissionGranted={permission?.granted === true}
        onClose={() => setScanOpen(false)}
        onScan={(raw) => {
          const code = normalizeCode(raw);
          if (!code) return;
          setField("barcode", code);
          setScanOpen(false);
        }}
      />

      <BottomSheet visible={categoryOpen} onClose={() => setCategoryOpen(false)} title="التصنيف">
        {categoriesLoading ? <LoadingState label="جارٍ تحميل التصنيفات..." /> : null}
        <ErrorBanner message={categoriesError} />
        <ScrollView style={styles.categoryList} keyboardShouldPersistTaps="handled">
          <Pressable
            style={styles.categoryRow}
            onPress={() => {
              setField("category_id", "");
              setCategoryOpen(false);
            }}
            accessibilityRole="button"
          >
            <AppText style={styles.categoryText}>بدون تصنيف</AppText>
            {!values.category_id ? <Icon name="check" size={18} color={colors.green} /> : null}
          </Pressable>
          {categories.map((category) => {
            const selected = String(category.id) === values.category_id;
            return (
              <Pressable
                key={category.id}
                style={styles.categoryRow}
                onPress={() => {
                  setField("category_id", String(category.id));
                  setCategoryOpen(false);
                }}
                accessibilityRole="button"
              >
                <AppText style={styles.categoryText}>{category.name}</AppText>
                {selected ? <Icon name="check" size={18} color={colors.green} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
        {!categoriesLoading && categories.length === 0 && !categoriesError ? (
          <AppText style={styles.help}>لا توجد تصنيفات نشطة. أضف تصنيفًا من تطبيق الكاشير.</AppText>
        ) : null}
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  flex: { flex: 1 },
  content: {
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
    padding: layout.screenPaddingHorizontal,
    paddingTop: spacing.md,
    gap: spacing.md,
  },
  group: { gap: spacing.sm },
  groupLabel: { color: colors.text, ...typeScale.label },
  select: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    backgroundColor: colors.white,
    paddingHorizontal: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  selectText: { color: colors.text, fontSize: 14, flex: 1 },
  selectPlaceholder: { color: colors.muted },
  scanBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  barcodeRow: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
  barcodeField: { flex: 1 },
  fieldError: { color: colors.red, fontSize: 12 },
  help: { color: colors.muted, ...typeScale.caption, fontWeight: "500" },
  imageCard: {
    flexDirection: "row",
    gap: spacing.md,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.line,
    borderRadius: 16,
    backgroundColor: colors.white,
    padding: spacing.md,
  },
  imagePreview: {
    width: 96,
    height: 96,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: colors.graySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  image: { width: 96, height: 96, borderRadius: 14 },
  imageBody: { flex: 1, gap: spacing.sm, minWidth: 0 },
  imageTitle: { color: colors.text, ...typeScale.label },
  imageActions: { flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" },
  imageNote: { color: colors.green, ...typeScale.caption, fontWeight: "700" },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: colors.surface,
  },
  footerInner: { width: "100%", maxWidth: 720, alignSelf: "center" },
  categoryRow: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  categoryList: { maxHeight: 420 },
  categoryText: { color: colors.text, ...typeScale.body, fontWeight: "600" },
});
