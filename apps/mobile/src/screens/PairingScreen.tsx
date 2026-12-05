import { normalizeServerAddress } from "@cashier/shared";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useCallback, useEffect, useRef, useState } from "react";
import { interpretQrScan, resolvePairingMode } from "../lib/pairingFlow";
import {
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
  Subtitle,
  Title,
  colors,
} from "../components/ui";
import { radii, spacing } from "../theme";

type Mode = "scan" | "manual";

export function PairingScreen() {
  const auth = useAuth();
  const [permission, requestPermission] = useCameraPermissions();
  const [mode, setMode] = useState<Mode>("manual");
  const userSetMode = useRef(false);
  const [serverUrl, setServerUrl] = useState("http://192.168.1.2:3000");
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

  // If camera is permanently denied, manual mode always works.
  const resolvedMode: Mode = resolvePairingMode(mode, permission);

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
    const ascii = digits.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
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

  const showScan =
    resolvedMode === "scan" && permission?.granted && !pairingName;
  const canAskCamera = permission?.canAskAgain ?? true;
  const cameraDenied = permission && !permission.granted && !permission.canAskAgain;

  return (
    <Screen>
      <ScreenHeader icon="🔗" title="ربط الجهاز" subtitle="امسح QR أو أدخل الكود يدويًا" />
      <Card>
        <Subtitle>
          امسح رمز QR من جهاز الكاشير، أو أدخل العنوان والكود يدويًا.
        </Subtitle>

        <View style={styles.modeRow}>
          <Pressable
            style={[styles.modeBtn, resolvedMode === "scan" ? styles.modeBtnActive : null]}
            onPress={() => {
              userSetMode.current = true;
              setBanner(null);
              setScanMessage(null);
              setMode("scan");
            }}
            accessibilityRole="button"
          >
            <AppText style={[styles.modeText, resolvedMode === "scan" ? styles.modeTextActive : null]}>
              مسح QR
            </AppText>
          </Pressable>
          <Pressable
            style={[styles.modeBtn, resolvedMode === "manual" ? styles.modeBtnActive : null]}
            onPress={() => {
              userSetMode.current = true;
              setBanner(null);
              setScanMessage(null);
              setMode("manual");
            }}
            accessibilityRole="button"
          >
            <AppText style={[styles.modeText, resolvedMode === "manual" ? styles.modeTextActive : null]}>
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

        {resolvedMode === "scan" ? (
          <View style={styles.scanArea}>
            {showScan ? (
              <View style={styles.cameraWrap}>
                <CameraView
                  style={styles.camera}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                  onBarcodeScanned={scanLock.current ? undefined : handleBarcode}
                />
              </View>
            ) : (
              <View style={styles.cameraFallback}>
                <AppText style={styles.fallbackText}>
                  {cameraDenied
                    ? "صلاحية الكاميرا مرفوضة. يمكنك السماح بها من إعدادات الجهاز أو استخدام الإدخال اليدوي."
                    : "نحتاج صلاحية الكاميرا لمسح رمز الربط."}
                </AppText>
                {canAskCamera ? (
                  <Button
                    label="السماح بالكاميرا"
                    onPress={() => void requestPermission()}
                  />
                ) : null}
                <Button
                  label="إدخال يدوي"
                  onPress={() => setMode("manual")}
                  tone="quiet"
                />
              </View>
            )}
            {scanMessage ? (
              <AppText style={styles.scanMessage}>{scanMessage}</AppText>
            ) : null}
          </View>
        ) : (
          <View style={styles.manual}>
            <Field
              label="عنوان جهاز الكاشير"
              value={serverUrl}
              onChangeText={setServerUrl}
              placeholder="http://192.168.1.2:3000"
              keyboardType="url"
              error={errors.serverUrl ?? null}
              inputRef={serverRef}
            />
            <Field
              label="كود الربط"
              value={code}
              onChangeText={setCode}
              placeholder="6 أرقام"
              keyboardType="numeric"
              error={errors.code ?? null}
            />
            <Button label="ربط الجهاز" onPress={submitManual} loading={busy} />
          </View>
        )}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  modeRow: { flexDirection: "row", gap: spacing.sm },
  modeBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.white,
  },
  modeBtnActive: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  modeText: { color: colors.muted, fontSize: 14, fontWeight: "700" },
  modeTextActive: { color: colors.brandDark },
  scanArea: { gap: spacing.md },
  cameraWrap: {
    overflow: "hidden",
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.navy,
  },
  camera: { width: "100%", height: 280 },
  cameraFallback: { gap: spacing.md, paddingVertical: spacing.sm },
  fallbackText: { color: colors.muted, fontSize: 14, textAlign: "right", lineHeight: 22 },
  scanMessage: { color: colors.red, fontSize: 14, textAlign: "center", fontWeight: "600" },
  pairingState: {
    backgroundColor: colors.brandSoft,
    borderRadius: radii.input,
    padding: spacing.md,
  },
  pairingText: { color: colors.brandDark, fontSize: 14, fontWeight: "700", textAlign: "center" },
  manual: { gap: spacing.md },
});
