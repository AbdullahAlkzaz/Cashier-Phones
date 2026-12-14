export type ToastTone = "success" | "info" | "warning" | "error";

export type ToastItem = {
  id: string;
  message: string;
  tone: ToastTone;
  durationMs: number;
};

export function createToast(
  input: { message: string; tone?: ToastTone; durationMs?: number },
  now: number,
  seq: number,
): ToastItem {
  const tone: ToastTone =
    input.tone === "success" || input.tone === "warning" || input.tone === "error"
      ? input.tone
      : "info";
  const durationMs =
    typeof input.durationMs === "number" && Number.isFinite(input.durationMs) && input.durationMs > 0
      ? input.durationMs
      : 3000;
  return {
    id: `t-${now}-${seq}`,
    message: input.message,
    tone,
    durationMs,
  };
}

export function enqueueToast(queue: ToastItem[], toast: ToastItem, max = 3): ToastItem[] {
  const next = [...queue, toast];
  return next.length > max ? next.slice(next.length - max) : next;
}

export function dismissToast(queue: ToastItem[], id: string): ToastItem[] {
  return queue.filter((t) => t.id !== id);
}

export type ConfirmTone = "primary" | "danger";

export type ConfirmOptions = {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
};

export function normalizeConfirmOptions(options: ConfirmOptions): Required<Pick<ConfirmOptions, "title" | "message" | "confirmLabel" | "cancelLabel" | "tone">> {
  return {
    title: options.title || "تأكيد",
    message: options.message || "",
    confirmLabel: options.confirmLabel || "موافق",
    cancelLabel: options.cancelLabel || "إلغاء",
    tone: options.tone === "danger" ? "danger" : "primary",
  };
}
