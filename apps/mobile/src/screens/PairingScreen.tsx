import { normalizeServerAddress } from "@cashier/shared";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useCallback, useEffect, useRef, useState } from "react";
import { interpretQrScan } from "../lib/pairingFlow";
import {
  Linking,
  Pressable,
  StyleSheet,
  View,
  type TextInputInstance,
} from "react-native";
import { useAuth } from "../state/AuthProvider";
import {
  AppText,
  Button,
  Card,
  ErrorBanner,
  Field,
  Screen,
  ScreenHeader,
  colors,
} from "../components/ui";
import { radii, spacing } from "../theme";

type Mode = "scan" | "manual";

export function PairingScreen() {
  const auth = useAuth();
  const [permission, requestPermission] = useCameraPermissions();
  const [mode, setMode] = useState<Mode>("manual");
  const userSetMode = useRef(false);
  const [serverUrl, setServerUrl] = useState("");
  const [code, setCode] = useState("");
  const [errors, setErrors] = useState<{ serverUrl?: string; code?: string }>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pairingName, setPairingName] = useState<string | null>(null);
  const scanLock = useRef(false);
  const serverRef = useRef<TextInputInstance>(null);

  useEffect(() => {
    if (!permission || userSetMode.current) return;
    if (permission.granted || permission.canAskAgain) setMode("scan");
  }, [permission]);

  const submitManual = async () => {
    setBanner(null);
    const next: { serverUrl?: string; code?: string } = {};
    let normalized = "";
    try {
      normalized = normalizeServerAddress(serverUrl);
    } catch (error) {
      next.serverUrl =
        error instanceof Error ? error.message : "عنوان جهاز الكاشير غير صحيح";
    }
    const digits = code.replace(/[^\d\u0660-\u0669\u06f0-\u06f9]/g, "");
    const ascii = digits
      .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
      .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
    if (!/^\d{6}$/.test(ascii)) next.code = "أدخل كود الربط المكوّن من 6 أرقام";

    setErrors(next);
    if (Object.keys(next).length) return;

    setBusy(true);
    try {
      await auth.pairManual({ serverUrl: normalized, code: ascii });
    } catch (error) {
      const view = await auth.handleError(error);
      if (view.action !== "pairing" && view.action !== "reenterKey") {
        setBanner(view.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleBarcode = useCallback(
    async ({ data }: { data?: string }) => {
      if (busy) return;
      const result = interpretQrScan(typeof data === "string" ? data : "", scanLock.current);
      if (result.action === "ignore") return;
      if (result.action === "invalid") {
        setScanMessage("هذا ليس رمز ربط من الكاشير");
        return;
      }
      scanLock.current = true;
      setScanMessage(null);
      setBanner(null);
      setPairingName(result.link.serverName?.trim() || "جهاز الكاشير");
      setBusy(true);
      try {
        await auth.pairScanned(result.link);
      } catch (error) {
        scanLock.current = false;
        setPairingName(null);
        const view = await auth.handleError(error);
        setBanner(view.message);
      } finally {
        setBusy(false);
      }
    },
    [auth, busy],
  );

  const cameraGranted = permission?.granted ?? false;
  const canAskCamera = permission?.canAskAgain ?? true;
  const cameraDenied = permission !== null && !cameraGranted && !canAskCamera;
  const showScan = mode === "scan" && cameraGranted && !pairingName;

  return (
    <Screen>
      <ScreenHeader icon="qr-code" title="ربط الجهاز" />

      <Card>
        <View style={styles.steps}>
          <Step number={1} text="على جهاز الكاشير افتح «الموظفين» من القائمة." />
          <Step number={2} text="اختر تبويب «الأجهزة»." />
          <Step number={3} text="اضغط «إضافة جهاز» ثم «إنشاء كود الربط»." />
          <Step number={4} text="امسح رمز QR الظاهر هنا، أو أدخل العنوان والكود يدويًا." />
        </View>

        <View style={styles.modeRow}>
          <Pressable
            style={[styles.modeBtn, mode === "scan" ? styles.modeBtnActive : null]}
            onPress={() => {
              userSetMode.current = true;
              setBanner(null);
              setScanMessage(null);
              setMode("scan");
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: mode === "scan" }}
          >
            <AppText style={[styles.modeText, mode === "scan" ? styles.modeTextActive : null]}>
              مسح QR
            </AppText>
          </Pressable>
          <Pressable
            style={[styles.modeBtn, mode === "manual" ? styles.modeBtnActive : null]}
            onPress={() => {
              userSetMode.current = true;
              setBanner(null);
              setScanMessage(null);
              setMode("manual");
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: mode === "manual" }}
          >
            <AppText style={[styles.modeText, mode === "manual" ? styles.modeTextActive : null]}>
              إدخال يدوي
            </AppText>
          </Pressable>
        </View>

        <ErrorBanner message={banner} onPress={() => serverRef.current?.focus()} />

        {pairingName ? (
          <View style={styles.pairingState}>
            <AppText style={styles.pairingText}>جارٍ الربط مع {pairingName}...</AppText>
          </View>
        ) : null}

        {mode === "scan" ? (
          <View style={styles.scanArea}>
            <View style={styles.viewfinder}>
              {showScan ? (
                <CameraView
                  style={StyleSheet.absoluteFill}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                  onBarcodeScanned={scanLock.current ? undefined : handleBarcode}
                />
              ) : (
                <View style={styles.viewfinderEmpty}>
                  <AppText style={styles.fallbackText}>
                    {cameraDenied
                      ? "صلاحية الكاميرا مرفوضة. افتح إعدادات الجهاز للسماح بها، أو اختر الإدخال اليدوي."
                      : "نحتاج صلاحية الكاميرا لمسح رمز الربط."}
                  </AppText>
                  {cameraDenied ? (
                    <Button
                      label="فتح إعدادات الجهاز"
                      icon="settings"
                      onPress={() => void Linking.openSettings()}
                    />
                  ) : (
                    <Button
                      label="السماح بالكاميرا"
                      icon="camera"
                      onPress={() => void requestPermission()}
                    />
                  )}
                </View>
              )}
              <View style={[styles.corner, styles.cornerTopStart]} />
              <View style={[styles.corner, styles.cornerTopEnd]} />
              <View style={[styles.corner, styles.cornerBottomStart]} />
              <View style={[styles.corner, styles.cornerBottomEnd]} />
            </View>
            {scanMessage ? <AppText style={styles.scanMessage}>{scanMessage}</AppText> : null}
          </View>
        ) : (
          <View style={styles.manual}>
            <Field
              label="عنوان جهاز الكاشير"
              value={serverUrl}
              onChangeText={setServerUrl}
              placeholder="http://192.168.1.2:4800"
              keyboardType="url"
              error={errors.serverUrl ?? null}
              inputRef={serverRef}
              inputStyle={styles.ltrInput}
            />
            <Field
              label="كود الربط"
              value={code}
              onChangeText={setCode}
              placeholder="6 أرقام"
              keyboardType="number-pad"
              maxLength={6}
              error={errors.code ?? null}
              inputStyle={styles.codeInput}
            />
            <Button label="ربط الجهاز" onPress={submitManual} loading={busy} />
          </View>
        )}
      </Card>
    </Screen>
  );
}

function Step({ number, text }: { number: number; text: string }) {
  return (
    <View style={styles.step}>
      <View style={styles.stepNumber}>
        <AppText style={styles.stepNumberText}>{number}</AppText>
      </View>
      <AppText style={styles.stepText}>{text}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  steps: { gap: spacing.sm },
  step: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  stepNumber: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  stepNumberText: { color: colors.brandDark, fontSize: 12, fontWeight: "800" },
  stepText: { flex: 1, color: colors.text, fontSize: 14, lineHeight: 22 },

  modeRow: {
    flexDirection: "row",
    gap: 3,
    padding: 3,
    marginTop: spacing.xs,
    borderRadius: radii.pill,
    backgroundColor: colors.graySoft,
  },
  modeBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  modeBtnActive: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line },
  modeText: { color: colors.muted, fontSize: 14, fontWeight: "700" },
  modeTextActive: { color: colors.brandDark },

  scanArea: { gap: spacing.md },
  viewfinder: {
    width: "100%",
    aspectRatio: 1,
    borderRadius: radii.card,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.graySoft,
  },
  viewfinderEmpty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.lg,
    padding: spacing.xl,
  },
  fallbackText: { color: colors.muted, fontSize: 14, lineHeight: 22, textAlign: "center" },
  corner: {
    position: "absolute",
    width: 26,
    height: 26,
    borderColor: colors.brand,
  },
  cornerTopStart: { top: spacing.md, start: spacing.md, borderTopWidth: 3, borderStartWidth: 3, borderTopStartRadius: 8 },
  cornerTopEnd: { top: spacing.md, end: spacing.md, borderTopWidth: 3, borderEndWidth: 3, borderTopEndRadius: 8 },
  cornerBottomStart: { bottom: spacing.md, start: spacing.md, borderBottomWidth: 3, borderStartWidth: 3, borderBottomStartRadius: 8 },
  cornerBottomEnd: { bottom: spacing.md, end: spacing.md, borderBottomWidth: 3, borderEndWidth: 3, borderBottomEndRadius: 8 },
  scanMessage: { color: colors.red, fontSize: 14, textAlign: "center", fontWeight: "600" },

  pairingState: {
    backgroundColor: colors.brandSoft,
    borderRadius: radii.input,
    padding: spacing.md,
  },
  pairingText: { color: colors.brandDark, fontSize: 14, fontWeight: "700", textAlign: "center" },

  manual: { gap: spacing.md },
  ltrInput: { textAlign: "left", writingDirection: "ltr" },
  codeInput: {
    minHeight: 60,
    fontSize: 26,
    fontWeight: "800",
    letterSpacing: 8,
    textAlign: "center",
    writingDirection: "ltr",
  },
});
