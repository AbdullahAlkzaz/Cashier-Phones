import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useState } from "react";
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
import { AppBar, AppText, Button, ErrorBanner, Field, FilterChips } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { FORBIDDEN_SCREEN_MESSAGE } from "../lib/errors";
import { useHideTabBar } from "../navigation/TabBarVisibility";
import { isValidImei } from "@cashier/shared";
import { normalizeCode } from "../sales/scanMatch";
import { useAuth } from "../state/AuthProvider";
import { useFeedback } from "../ui/FeedbackProvider";
import { invalidateCache } from "../lib/memoryCache";
import { colors, contentBottomPadding, layout, spacing, typeScale } from "../theme";
import {
  CONDITION_OPTIONS,
  MAX_PHONE_DEVICES,
  MAX_PHONE_IMAGES,
  applyPhoneModelSuggestion,
  buildNewPhonesPayload,
  buildUsedPhonePayload,
  clearPickedPhoneBrand,
  emptyPhoneDevice,
  emptyPhoneForm,
  hasPhoneErrors,
  imeiScanConflict,
  phoneFormIsDirty,
  serverPhoneFieldErrors,
  validatePhoneForm,
  type PhoneCondition,
  type PhoneDeviceField,
  type PhoneFormErrors,
  type PhoneFormValues,
} from "./phoneForm";
import { applyCatalogTextInput, type CatalogSuggestion } from "../catalog/logic";
import { DeviceModelPicker } from "../components/DeviceModelPicker";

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

type ScanTarget = { index: number; field: "imei" | "imei2" };

export function PhoneFormScreen({
  onCancel,
  onSaved,
}: {
  onCancel: () => void;
  onSaved: (id: number, modelName: string, warning?: string) => void;
}) {
  useHideTabBar(true);
  const insets = useSafeAreaInsets();
  const { confirm: confirmDialog, toast } = useFeedback();
  const { handleError } = useAuth();

  const [values, setValues] = useState<PhoneFormValues>(emptyPhoneForm);
  const [images, setImages] = useState<ImagePicker.ImagePickerAsset[][]>([[]]);
  const [errors, setErrors] = useState<PhoneFormErrors>({ devices: [] });
  const [formError, setFormError] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [modelSelectedLabel, setModelSelectedLabel] = useState<string | null>(null);

  const { open: scanOpen, setOpen: setScanOpen, permission, openScanner } = useBarcodeScanner();
  const [scanTarget, setScanTarget] = useState<ScanTarget | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  const imageCount = images.reduce((total, list) => total + list.length, 0);
  const dirty = phoneFormIsDirty(values, imageCount);
  const used = values.condition === "used";

  const requestClose = useCallback(async () => {
    if (saving) return;
    if (!dirty) {
      onCancel();
      return;
    }
    const ok = await confirmDialog({
      title: "ترك الإضافة",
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

  const setScalar = useCallback(
    (field: "model_name" | "min_sale_price" | "condition_notes", value: string) => {
      setValues((current) => ({ ...current, [field]: value }));
      setErrors((current) => ({ ...current, [field]: undefined, form: undefined }));
      setFormError(null);
    },
    [],
  );

  const setDeviceField = useCallback((index: number, field: PhoneDeviceField, value: string) => {
    setValues((current) => ({
      ...current,
      devices: current.devices.map((device, i) =>
        i === index ? { ...device, [field]: value } : device,
      ),
    }));
    setErrors((current) => ({
      ...current,
      devices: current.devices.map((device, i) =>
        i === index ? { ...device, [field]: undefined } : device,
      ),
      form: undefined,
    }));
    setFormError(null);
  }, []);

  const setCondition = useCallback((next: PhoneCondition) => {
    setValues((current) => ({
      ...current,
      condition: next,
      devices: next === "used" ? current.devices.slice(0, 1) : current.devices,
    }));
    if (next === "used") setImages((current) => current.slice(0, 1));
    setErrors((current) => ({
      ...current,
      devices: current.devices.slice(0, next === "used" ? 1 : current.devices.length),
      form: undefined,
      images: undefined,
    }));
    setFormError(null);
  }, []);

  const addDevice = useCallback(() => {
    setValues((current) => {
      if (current.devices.length >= MAX_PHONE_DEVICES) return current;
      return { ...current, devices: [...current.devices, emptyPhoneDevice()] };
    });
    setImages((current) =>
      current.length >= MAX_PHONE_DEVICES ? current : [...current, []],
    );
    setErrors((current) => ({ ...current, devices: [...current.devices, {}], form: undefined }));
  }, []);

  const removeDevice = useCallback((index: number) => {
    setValues((current) => {
      if (current.devices.length <= 1) return current;
      return { ...current, devices: current.devices.filter((_, i) => i !== index) };
    });
    setImages((current) => current.filter((_, i) => i !== index));
    setErrors((current) => ({
      ...current,
      devices: current.devices.filter((_, i) => i !== index),
      form: undefined,
    }));
  }, []);

  const pickImages = useCallback(
    async (index: number, source: "library" | "camera") => {
      setImageError(null);
      setFormError(null);
      const currentCount = images[index]?.length ?? 0;
      const remaining = MAX_PHONE_IMAGES - currentCount;
      if (remaining <= 0) {
        setImageError(`الحد الأقصى ${MAX_PHONE_IMAGES} صور للهاتف`);
        return;
      }

      const permissionResult =
        source === "camera"
          ? await ImagePicker.requestCameraPermissionsAsync()
          : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permissionResult.granted) {
        setImageError(
          source === "camera"
            ? "يلزم السماح بالكاميرا لتصوير الهاتف"
            : "يلزم السماح بالصور لاختيار صور الهاتف",
        );
        return;
      }

      const result =
        source === "camera"
          ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.7 })
          : await ImagePicker.launchImageLibraryAsync({
              mediaTypes: ["images"],
              quality: 0.8,
              allowsMultipleSelection: true,
              selectionLimit: remaining,
            });
      if (result.canceled) return;

      const valid: ImagePicker.ImagePickerAsset[] = [];
      for (const asset of result.assets) {
        if (!imageMime(asset)) {
          setImageError("اختر صور JPG أو PNG أو WebP");
          continue;
        }
        if (asset.fileSize && asset.fileSize > MAX_IMAGE_BYTES) {
          setImageError("حجم الصورة يجب ألا يتجاوز 5 ميجابايت");
          continue;
        }
        valid.push(asset);
      }
      if (valid.length === 0) return;
      setImages((current) =>
        current.map((list, i) => (i === index ? [...list, ...valid].slice(0, MAX_PHONE_IMAGES) : list)),
      );
      setErrors((current) => ({ ...current, images: undefined }));
    },
    [images],
  );

  const removeImage = useCallback((index: number, imageIndex: number) => {
    setImages((current) =>
      current.map((list, i) => (i === index ? list.filter((_, j) => j !== imageIndex) : list)),
    );
  }, []);

  const startScan = useCallback(
    (index: number, field: "imei" | "imei2") => {
      setScanTarget({ index, field });
      setScanError(null);
      void openScanner().then((opened) => {
        if (!opened) setScanError("يلزم السماح بالكاميرا لمسح IMEI");
      });
    },
    [openScanner],
  );

  // Confirm mode: the scanner stays open until "إضافة" is pressed. A repeated
  // IMEI is refused here, so the error shows under the camera and scanning goes on.
  const confirmScan = useCallback(
    (raw: string) => {
      if (!scanTarget) return;
      const code = normalizeCode(raw);
      if (!code) return;
      if (!isValidImei(code)) {
        setScanError("الكود الممسوح مش رقم IMEI صالح");
        return;
      }
      const conflict = imeiScanConflict(values.devices, scanTarget, code);
      if (conflict) {
        setScanError(conflict);
        return;
      }
      setDeviceField(scanTarget.index, scanTarget.field, code);
      setScanError(null);
      setScanOpen(false);
    },
    [scanTarget, setDeviceField, setScanOpen, values.devices],
  );

  const submit = useCallback(async () => {
    if (saving) return;
    setFormError(null);
    const validation = validatePhoneForm(values, {
      imageCounts: images.map((list) => list.length),
    });
    setErrors(validation.errors);
    if (!validation.parsed) {
      setFormError("راجع الحقول المظللة بالأحمر");
      return;
    }
    const parsed = validation.parsed;
    setSaving(true);

    let created: Array<{ id: number }> = [];
    try {
      if (parsed.condition === "used") {
        const one = await api.createUsedPhone(buildUsedPhonePayload(parsed));
        created = [one];
      } else {
        created = await api.createNewPhones(buildNewPhonesPayload(parsed));
      }
      invalidateCache("phones");
      invalidateCache("products");
    } catch (error) {
      setSaving(false);
      if (error instanceof ApiError) {
        if (error.code === "DUPLICATE_IMEI") {
          setErrors((current) => ({
            ...current,
            devices: current.devices.map((device, index) =>
              index === 0 ? { ...device, imei: error.messageAr } : device,
            ),
          }));
          return;
        }
        if (error.fields?.length) {
          const mapped = serverPhoneFieldErrors(error.fields);
          setErrors(mapped);
          if (hasPhoneErrors(mapped)) return;
        }
      }
      const view = await handleError(error);
      if (view.action !== "none") return;
      if (view.message !== FORBIDDEN_SCREEN_MESSAGE) setFormError(view.message);
      return;
    }

    let failedUploads = 0;
    for (const [index, phone] of created.entries()) {
      const assets = images[index] ?? [];
      if (assets.length === 0) continue;
      const files = assets.map((asset) => {
        const mime = imageMime(asset) ?? "image/jpeg";
        return {
          uri: asset.uri,
          name: asset.fileName || `phone-${phone.id}-${Date.now()}.${extensionFor(mime)}`,
          type: mime,
        };
      });
      try {
        await api.uploadPhoneImages(phone.id, files);
      } catch {
        failedUploads += 1;
      }
    }

    setSaving(false);
    const warning =
      failedUploads > 0
        ? "تم تسجيل الهاتف، لكن الصور ما اترفعتش. افتح تفاصيل الهاتف وارفعها من هناك."
        : undefined;
    onSaved(created[0]?.id ?? 0, parsed.modelName, warning);
  }, [handleError, images, onSaved, saving, values]);

  const imageLabel = used ? "صور الهاتف (صورة واحدة على الأقل)" : "صور الهاتف (اختيارية)";

  return (
    <View style={styles.root}>
      <AppBar title="إضافة هاتف" onBack={requestClose} />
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
          {formError || hasPhoneErrors(errors) ? (
            <ErrorBanner message={formError ?? "راجع الحقول المظللة بالأحمر"} />
          ) : null}
          {!scanOpen && scanError ? <ErrorBanner message={scanError} /> : null}

          <View style={styles.noteCard}>
            <Icon name="info" size={18} color={colors.amber} />
            <AppText style={styles.noteText}>
              رصيد افتتاحي: الإضافة من هنا لا تخصم من الخزنة ولا تسجّل بيانات بائع. للشراء الفعلي استخدم
              فاتورة شراء من صفحة المشتريات.
            </AppText>
          </View>

          <DeviceModelPicker
            label="اسم الموديل"
            value={values.model_name}
            onChangeText={(text) => {
              const next = applyCatalogTextInput(text, {
                value: values.model_name,
                catalog_model_id: null,
                selectedLabel: modelSelectedLabel,
              });
              setModelSelectedLabel(next.selectedLabel);
              setValues((current) => {
                const withName = { ...current, model_name: next.value };
                return next.selectedLabel ? withName : clearPickedPhoneBrand(withName);
              });
              if (errors.model_name) setErrors((current) => ({ ...current, model_name: undefined }));
            }}
            onPick={(item: CatalogSuggestion) => {
              const model = item.model?.trim() || item.label;
              setModelSelectedLabel(model);
              setValues((current) => applyPhoneModelSuggestion(current, item));
              setErrors((current) => ({ ...current, model_name: undefined }));
            }}
            placeholder="مثال: iPhone 13 Pro Max"
            error={errors.model_name}
            selectedLabel={modelSelectedLabel}
          />
          {values.brand ? <AppText style={styles.brandHint}>الماركة: {values.brand}</AppText> : null}

          <View style={styles.group}>
            <AppText style={styles.groupLabel}>النوع</AppText>
            <FilterChips
              items={CONDITION_OPTIONS.map((option) => ({ key: option.key, label: option.label }))}
              selected={values.condition}
              onSelect={(key) => setCondition(key as PhoneCondition)}
            />
          </View>

          {values.devices.map((device, index) => {
            const deviceErrors = errors.devices[index] ?? {};
            const deviceImages = images[index] ?? [];
            return (
              <View key={index} style={styles.deviceCard}>
                <View style={styles.deviceHeader}>
                  <AppText style={styles.deviceTitle}>
                    {used ? "الهاتف المستعمل" : `جهاز ${index + 1}`}
                  </AppText>
                  {!used && values.devices.length > 1 ? (
                    <Pressable
                      onPress={() => removeDevice(index)}
                      accessibilityRole="button"
                      accessibilityLabel={`حذف جهاز ${index + 1}`}
                      style={styles.removeDevice}
                    >
                      <Icon name="trash-2" size={18} color={colors.red} />
                    </Pressable>
                  ) : null}
                </View>

                <View style={styles.scanRow}>
                  <View style={styles.scanField}>
                    <Field
                      label="IMEI1"
                      value={device.imei}
                      onChangeText={(value) => setDeviceField(index, "imei", value)}
                      placeholder="14 أو 15 رقم"
                      error={deviceErrors.imei}
                      keyboardType="number-pad"
                      maxLength={15}
                    />
                  </View>
                  <Pressable
                    style={styles.scanBtn}
                    onPress={() => startScan(index, "imei")}
                    accessibilityRole="button"
                    accessibilityLabel="مسح IMEI1 بالكاميرا"
                  >
                    <Icon name="scan-barcode" size={20} color={colors.brandDark} />
                  </Pressable>
                </View>

                <View style={styles.scanRow}>
                  <View style={styles.scanField}>
                    <Field
                      label="IMEI2 (اختياري)"
                      value={device.imei2}
                      onChangeText={(value) => setDeviceField(index, "imei2", value)}
                      placeholder="اختياري"
                      error={deviceErrors.imei2}
                      keyboardType="number-pad"
                      maxLength={15}
                    />
                  </View>
                  <Pressable
                    style={styles.scanBtn}
                    onPress={() => startScan(index, "imei2")}
                    accessibilityRole="button"
                    accessibilityLabel="مسح IMEI2 بالكاميرا"
                  >
                    <Icon name="scan-barcode" size={20} color={colors.brandDark} />
                  </Pressable>
                </View>
                <Field
                  label="السيريال (اختياري)"
                  value={device.serial}
                  onChangeText={(value) => setDeviceField(index, "serial", value)}
                  placeholder="S12345"
                  error={deviceErrors.serial}
                  maxLength={60}
                />

                {!used ? (
                  <View style={styles.twoCols}>
                    <View style={styles.col}>
                      <Field
                        label="السعة"
                        value={device.storage}
                        onChangeText={(value) => setDeviceField(index, "storage", value)}
                        placeholder="128GB"
                        error={deviceErrors.storage}
                        maxLength={40}
                      />
                    </View>
                    <View style={styles.col}>
                      <Field
                        label="اللون"
                        value={device.color}
                        onChangeText={(value) => setDeviceField(index, "color", value)}
                        placeholder="أسود"
                        error={deviceErrors.color}
                        maxLength={40}
                      />
                    </View>
                  </View>
                ) : null}

                <View style={styles.twoCols}>
                  <View style={styles.col}>
                    <Field
                      label="سعر الشراء بالجنيه"
                      value={device.cost_price}
                      onChangeText={(value) => setDeviceField(index, "cost_price", value)}
                      keyboardType="decimal-pad"
                      error={deviceErrors.cost_price}
                    />
                  </View>
                  <View style={styles.col}>
                    <Field
                      label="سعر البيع بالجنيه"
                      value={device.sale_price}
                      onChangeText={(value) => setDeviceField(index, "sale_price", value)}
                      keyboardType="decimal-pad"
                      error={deviceErrors.sale_price}
                    />
                  </View>
                </View>

                {used ? (
                  <Field
                    label="الحد الأدنى للبيع بالجنيه"
                    value={values.min_sale_price}
                    onChangeText={(value) => setScalar("min_sale_price", value)}
                    keyboardType="decimal-pad"
                    error={errors.min_sale_price}
                  />
                ) : null}

                <View style={styles.imageBlock}>
                  <View style={styles.imageHeader}>
                    <AppText style={styles.groupLabel}>{imageLabel}</AppText>
                    <AppText style={styles.imageCount}>
                      {deviceImages.length} / {MAX_PHONE_IMAGES}
                    </AppText>
                  </View>
                  {deviceImages.length > 0 ? (
                    <View style={styles.thumbs}>
                      {deviceImages.map((asset, imageIndex) => (
                        <View key={`${asset.uri}-${imageIndex}`} style={styles.thumbWrap}>
                          <Image source={{ uri: asset.uri }} style={styles.thumb} />
                          <Pressable
                            onPress={() => removeImage(index, imageIndex)}
                            accessibilityRole="button"
                            accessibilityLabel={`حذف صورة ${imageIndex + 1}`}
                            style={styles.thumbRemove}
                          >
                            <Icon name="x" size={14} color={colors.white} />
                          </Pressable>
                        </View>
                      ))}
                    </View>
                  ) : null}
                  <View style={styles.imageActions}>
                    <Button
                      label="اختيار صور"
                      icon="image"
                      tone="secondary"
                      onPress={() => void pickImages(index, "library")}
                      disabled={deviceImages.length >= MAX_PHONE_IMAGES}
                    />
                    <Button
                      label="تصوير"
                      icon="camera"
                      tone="secondary"
                      onPress={() => void pickImages(index, "camera")}
                      disabled={deviceImages.length >= MAX_PHONE_IMAGES}
                    />
                  </View>
                  <ErrorBanner message={imageError} />
                  {used ? (
                    <>
                      <AppText style={styles.help}>صورة واحدة على الأقل مطلوبة للهاتف المستعمل.</AppText>
                      {errors.images ? <AppText style={styles.fieldError}>{errors.images}</AppText> : null}
                    </>
                  ) : null}
                </View>
              </View>
            );
          })}

          {!used ? (
            <Button
              label={values.devices.length >= MAX_PHONE_DEVICES ? "وصلت للحد الأقصى" : "إضافة جهاز"}
              icon="plus"
              tone="secondary"
              onPress={addDevice}
              disabled={values.devices.length >= MAX_PHONE_DEVICES}
            />
          ) : null}

          {used ? (
            <Field
              label="ملاحظات الحالة"
              value={values.condition_notes}
              onChangeText={(value) => setScalar("condition_notes", value)}
              placeholder="مثال: خدوش خفيفة على الظهر، البطارية 85%"
              error={errors.condition_notes}
              multiline
              maxLength={500}
            />
          ) : null}

        </ScrollView>

        <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
          <View style={styles.footerInner}>
            <Button
              label={saving ? "جارٍ الحفظ…" : "حفظ الهاتف"}
              icon="save"
              tone="confirm"
              loading={saving}
              onPress={() => void submit()}
            />
          </View>
        </View>
      </KeyboardAvoidingView>

      <BarcodeScannerModal
        visible={scanOpen}
        permissionGranted={permission?.granted === true}
        onClose={() => setScanOpen(false)}
        onScan={() => setScanError(null)}
        confirm
        onConfirm={confirmScan}
        validateConfirm={isValidImei}
        error={scanOpen ? scanError : null}
        hint="امسح رقم IMEI من كرتونة الهاتف"
      />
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
  noteCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.amberBorder,
    backgroundColor: colors.amberSoft,
    borderRadius: 14,
    padding: spacing.md,
  },
  noteText: { flex: 1, color: colors.text, ...typeScale.secondary },
  brandHint: { marginTop: -spacing.xs, color: colors.muted, ...typeScale.caption },
  group: { gap: spacing.sm },
  groupLabel: { color: colors.text, ...typeScale.label },
  deviceCard: {
    gap: spacing.md,
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: spacing.md,
  },
  deviceHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  deviceTitle: { color: colors.navy, ...typeScale.section },
  removeDevice: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
  },
  scanRow: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
  scanField: { flex: 1 },
  scanBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  twoCols: { flexDirection: "row", gap: spacing.sm },
  col: { flex: 1 },
  imageBlock: { gap: spacing.sm },
  imageHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  imageCount: { color: colors.muted, ...typeScale.caption },
  thumbs: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  thumbWrap: { position: "relative" },
  thumb: { width: 64, height: 64, borderRadius: 12, backgroundColor: colors.graySoft },
  thumbRemove: {
    position: "absolute",
    top: -6,
    end: -6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.red,
    alignItems: "center",
    justifyContent: "center",
  },
  imageActions: { flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" },
  help: { color: colors.muted, ...typeScale.caption, fontWeight: "500" },
  fieldError: { color: colors.red, fontSize: 12 },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: colors.surface,
  },
  footerInner: { width: "100%", maxWidth: 720, alignSelf: "center" },
});
