import { CameraView, useCameraPermissions } from "expo-camera";
import { useCallback, useEffect, useState } from "react";
import { Modal, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "./Icon";
import { AppText, Button, EmptyState, ErrorBanner, IconButton } from "./ui";
import { colors, spacing, typeScale } from "../theme";
import { normalizeCode } from "../sales/scanMatch";
import { SCAN_HOLD_MS, heldScanView, holdScan, type HeldScan } from "./scanConfirm";

/** EAN/UPC and Code128 are what shop barcodes use in Egypt. */
export const BARCODE_TYPES = ["ean13", "ean8", "code128", "upc_a", "upc_e"] as const;

/** Camera permission plus the open/close state shared by sales and inventory. */
export function useBarcodeScanner() {
  const [open, setOpen] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();

  const openScanner = useCallback(async () => {
    if (!permission?.granted) {
      const result = await requestPermission();
      if (!result.granted) return false;
    }
    setOpen(true);
    return true;
  }, [permission, requestPermission]);

  return { open, setOpen, permission, openScanner };
}

export function BarcodeScannerModal({
  visible,
  permissionGranted,
  onClose,
  onScan,
  confirm = false,
  onConfirm,
  validateConfirm,
  confirmInvalidText = "ده مش IMEI",
  confirmHint = "ثبّت الباركود الصح ثم اضغط إضافة",
  error,
  note,
  hint = "وجّه الكاميرا نحو الباركود",
}: {
  visible: boolean;
  permissionGranted: boolean;
  onClose: () => void;
  /** Default mode: called for every read and the caller closes the scanner. In confirm mode this is only a "a code was read" notification. */
  onScan?: (code: string) => void;
  /**
   * Confirm mode keeps the camera open and holds the last code until the user
   * presses "إضافة". Nothing is filled in or closed automatically.
   */
  confirm?: boolean;
  onConfirm?: (code: string) => void;
  /** Decides whether the held code can be added (IMEI Luhn check for phones). */
  validateConfirm?: (code: string) => boolean;
  /** Shown under a held code that fails `validateConfirm`. */
  confirmInvalidText?: string;
  confirmHint?: string;
  error?: string | null;
  note?: string | null;
  hint?: string;
}) {
  const insets = useSafeAreaInsets();
  const [held, setHeld] = useState<HeldScan | null>(null);

  useEffect(() => {
    if (!visible) setHeld(null);
  }, [visible]);

  // Drop a held code once the camera stops seeing it.
  useEffect(() => {
    if (!confirm || !held) return;
    const timer = setTimeout(() => {
      setHeld((current) =>
        current && current.code === held.code && current.readAt === held.readAt ? null : current,
      );
    }, SCAN_HOLD_MS);
    return () => clearTimeout(timer);
  }, [confirm, held]);

  const view = heldScanView(held, Date.now(), validateConfirm ?? (() => true));

  const addHeldCode = () => {
    const current = heldScanView(held, Date.now(), validateConfirm ?? (() => true));
    if (!current.canConfirm) {
      setHeld(null);
      return;
    }
    onConfirm?.(current.code);
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.root, { paddingTop: Math.max(insets.top, spacing.md) }]}>
        <View style={styles.header}>
          <IconButton icon="x" label="إغلاق المسح" onPress={onClose} />
        </View>
        <View style={styles.body}>
          {permissionGranted ? (
            <View style={styles.frame}>
              <CameraView
                style={StyleSheet.absoluteFill}
                barcodeScannerSettings={{ barcodeTypes: [...BARCODE_TYPES] }}
                onBarcodeScanned={({ data }) => {
                  if (!data) return;
                  if (!confirm) {
                    onScan?.(data);
                    return;
                  }
                  const read = holdScan(data, Date.now(), normalizeCode);
                  if (read) {
                    setHeld(read);
                    onScan?.(read.code);
                  }
                }}
              />
              <View pointerEvents="none" style={styles.guide} />
            </View>
          ) : (
            <EmptyState message="يلزم السماح بالكاميرا لمسح الباركود" />
          )}

          {confirm ? (
            <View style={styles.confirmBar}>
              <View style={styles.confirmCodeBox}>
                <AppText
                  style={[
                    styles.confirmCode,
                    view.code && view.valid ? null : styles.confirmCodeIdle,
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.6}
                  accessibilityLabel={view.code ? `الباركود ${view.code}` : "لا يوجد باركود"}
                >
                  {view.code || "—"}
                </AppText>
                {view.code && !view.valid ? (
                  <AppText style={styles.confirmInvalid}>{confirmInvalidText}</AppText>
                ) : (
                  <AppText style={styles.confirmHint} numberOfLines={1}>
                    {confirmHint}
                  </AppText>
                )}
              </View>
              <Button
                label="إضافة"
                icon="check"
                tone="confirm"
                onPress={addHeldCode}
                disabled={!view.canConfirm}
              />
            </View>
          ) : null}
        </View>
        <View style={styles.hintBox}>
          {error ? <ErrorBanner message={error} /> : null}
          <View style={styles.hintRow}>
            <Icon
              name={note ? "circle-check" : "scan-barcode"}
              size={20}
              color={note ? colors.green : colors.text}
            />
            <AppText style={[styles.hint, note ? styles.hintDone : null]}>
              {note ?? hint}
            </AppText>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, alignItems: "flex-start" },
  body: { flex: 1, justifyContent: "center", paddingHorizontal: spacing.lg },
  frame: {
    height: 240,
    width: "100%",
    maxWidth: 520,
    alignSelf: "center",
    borderRadius: spacing.md,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: "hidden",
  },
  guide: {
    position: "absolute",
    start: spacing.lg,
    end: spacing.lg,
    top: "50%",
    height: 2,
    backgroundColor: colors.brand,
  },
  confirmBar: {
    marginTop: spacing.md,
    width: "100%",
    maxWidth: 520,
    alignSelf: "center",
    gap: spacing.sm,
  },
  confirmCodeBox: {
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    minHeight: 64,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: spacing.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  confirmCode: {
    color: colors.navy,
    ...typeScale.header,
    writingDirection: "ltr",
    textAlign: "center",
  },
  confirmCodeIdle: { color: colors.muted },
  confirmHint: { color: colors.muted, ...typeScale.caption },
  confirmInvalid: { color: colors.red, ...typeScale.caption },
  hintBox: { padding: spacing.lg, gap: spacing.sm },
  hintRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  hint: { textAlign: "center", color: colors.text, ...typeScale.section, fontWeight: "600" },
  hintDone: { color: colors.green },
});

/** Camera shown inside a screen (not a full-screen modal). Scanning stays on until closed. */
export function InlineBarcodeScanner({
  permissionGranted,
  onClose,
  onScan,
  note,
  hint = "وجّه الكاميرا نحو الباركود",
}: {
  permissionGranted: boolean;
  onClose: () => void;
  onScan: (code: string) => void;
  note?: string | null;
  hint?: string;
}) {
  return (
    <View style={inlineStyles.wrap}>
      {permissionGranted ? (
        <View style={inlineStyles.frame}>
          <CameraView
            style={StyleSheet.absoluteFill}
            barcodeScannerSettings={{ barcodeTypes: [...BARCODE_TYPES] }}
            onBarcodeScanned={({ data }) => {
              if (data) onScan(data);
            }}
          />
          <View pointerEvents="none" style={inlineStyles.guide} />
        </View>
      ) : (
        <EmptyState message="يلزم السماح بالكاميرا لمسح الباركود" />
      )}
      <View style={inlineStyles.bar}>
        <View style={inlineStyles.hintRow}>
          <Icon
            name={note ? "circle-check" : "scan-barcode"}
            size={18}
            color={note ? colors.green : colors.text}
          />
          <AppText style={[inlineStyles.hint, note ? inlineStyles.hintDone : null]} numberOfLines={2}>
            {note ?? hint}
          </AppText>
        </View>
        <Button label="إغلاق" icon="x" onPress={onClose} tone="quiet" />
      </View>
    </View>
  );
}

const inlineStyles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  frame: {
    height: 260,
    width: "100%",
    borderRadius: spacing.md,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: "hidden",
  },
  guide: {
    position: "absolute",
    start: spacing.lg,
    end: spacing.lg,
    top: "50%",
    height: 2,
    backgroundColor: colors.brand,
  },
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  hintRow: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  hint: { flex: 1, color: colors.text, ...typeScale.section, fontWeight: "600" },
  hintDone: { color: colors.green },
});
