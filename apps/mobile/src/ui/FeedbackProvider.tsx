import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { AppText, Button } from "../components/ui";
import { Icon } from "../components/Icon";
import { colors, radii, spacing, typeScale } from "../theme";
import {
  createToast,
  dismissToast,
  enqueueToast,
  normalizeConfirmOptions,
  type ConfirmOptions,
  type ToastItem,
  type ToastTone,
} from "./feedbackLogic";

type ToastInput = { message: string; tone?: ToastTone; durationMs?: number };

type FeedbackContextValue = {
  toast: (input: ToastInput) => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  toasts: ToastItem[];
  dismiss: (id: string) => void;
};

const FeedbackContext = createContext<FeedbackContextValue | null>(null);

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<{ options: Required<Pick<ConfirmOptions, "title" | "message" | "confirmLabel" | "cancelLabel" | "tone">>; resolve: (v: boolean) => void } | null>(null);
  const seq = useRef(0);
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismiss = useCallback((id: string) => {
    const t = timers.current.get(id);
    if (t) { clearTimeout(t); timers.current.delete(id); }
    setToasts((cur) => dismissToast(cur, id));
  }, []);

  const toast = useCallback((input: ToastInput) => {
    const msg = input.message?.trim();
    if (!msg) return;
    seq.current += 1;
    const item = createToast({ ...input, message: msg }, Date.now(), seq.current);
    setToasts((cur) => enqueueToast(cur, item, 3));
    const timer = setTimeout(() => {
      timers.current.delete(item.id);
      setToasts((cur) => dismissToast(cur, item.id));
    }, item.durationMs);
    timers.current.set(item.id, timer);
  }, []);

  useEffect(() => {
    return () => {
      for (const t of timers.current.values()) clearTimeout(t);
      timers.current.clear();
    };
  }, []);

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setConfirmState((cur) => {
        // No stacking: resolve previous as cancel.
        if (cur) cur.resolve(false);
        return { options: normalizeConfirmOptions(options), resolve };
      });
    });
  }, []);

  const closeConfirm = useCallback((result: boolean) => {
    setConfirmState((cur) => {
      if (cur) cur.resolve(result);
      return null;
    });
  }, []);

  const value = useMemo<FeedbackContextValue>(() => ({ toast, confirm, toasts, dismiss }), [toast, confirm, toasts, dismiss]);

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      <ConfirmDialog
        visible={confirmState !== null}
        title={confirmState?.options.title ?? ""}
        message={confirmState?.options.message ?? ""}
        confirmLabel={confirmState?.options.confirmLabel ?? "موافق"}
        cancelLabel={confirmState?.options.cancelLabel ?? "إلغاء"}
        tone={confirmState?.options.tone ?? "primary"}
        onConfirm={() => closeConfirm(true)}
        onCancel={() => closeConfirm(false)}
      />
    </FeedbackContext.Provider>
  );
}

export function useFeedback(): FeedbackContextValue {
  const ctx = useContext(FeedbackContext);
  if (!ctx) throw new Error("useFeedback must be used inside FeedbackProvider");
  return ctx;
}

function toneIcon(tone: ToastTone): { name: string; color: string; bg: string } {
  if (tone === "success") return { name: "circle-check", color: colors.green, bg: colors.greenSoft };
  if (tone === "warning") return { name: "triangle-alert", color: colors.amber, bg: colors.amberSoft };
  if (tone === "error") return { name: "circle-alert", color: colors.red, bg: colors.redSoft };
  return { name: "info", color: colors.brand, bg: colors.brandSoft };
}

export function ToastViewport() {
  const { toasts, dismiss } = useFeedback();
  if (toasts.length === 0) return null;
  return (
    <View pointerEvents="box-none" style={styles.viewport}>
      {toasts.map((t) => {
        const meta = toneIcon(t.tone);
        return (
          <View key={t.id} style={styles.toast} accessibilityRole="alert" accessibilityLiveRegion="polite">
            <View style={[styles.toastIcon, { backgroundColor: meta.bg }]}>
              <Icon name={meta.name} size={18} color={meta.color} />
            </View>
            <AppText style={styles.toastText}>{t.message}</AppText>
            <Pressable onPress={() => dismiss(t.id)} accessibilityRole="button" accessibilityLabel="إغلاق الرسالة" hitSlop={8} style={styles.toastClose}>
              <Icon name="x" size={16} color={colors.muted} />
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

function ConfirmDialog({
  visible,
  title,
  message,
  confirmLabel,
  cancelLabel,
  tone,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  tone: "primary" | "danger";
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onCancel} accessibilityLabel="إغلاق" />
        <View style={styles.dialog} accessibilityRole="alert">
          <AppText style={styles.dialogTitle}>{title}</AppText>
          {message ? <AppText style={styles.dialogMessage}>{message}</AppText> : null}
          <View style={styles.dialogActions}>
            <Button label={cancelLabel} tone="secondary" onPress={onCancel} />
            <Button label={confirmLabel} tone={tone === "danger" ? "destructive" : "confirm"} onPress={onConfirm} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  viewport: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    gap: spacing.sm,
  },
  toast: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    borderRadius: radii.input,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  toastIcon: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  toastText: { flex: 1, color: colors.text, ...typeScale.secondary },
  toastClose: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  overlay: {
    flex: 1,
    backgroundColor: "rgba(15, 29, 53, 0.35)",
    justifyContent: "center",
    padding: spacing.xl,
  },
  dialog: {
    backgroundColor: colors.white,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.lineSoft,
    padding: spacing.xl,
    gap: spacing.md,
  },
  dialogTitle: { color: colors.navy, ...typeScale.section },
  dialogMessage: { color: colors.text, ...typeScale.body },
  dialogActions: { flexDirection: "row", gap: spacing.sm, justifyContent: "flex-start", flexWrap: "wrap", marginTop: spacing.xs },
});
