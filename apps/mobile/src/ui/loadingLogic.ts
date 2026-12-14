export type BootStep = "connection" | "auth" | "ready";

export function bootStep(connectionStatus: "loading" | "ready", authStatus: "loading" | "ready"): BootStep {
  if (connectionStatus === "loading") return "connection";
  if (authStatus === "loading") return "auth";
  return "ready";
}

export function bootStatusText(step: BootStep): string {
  if (step === "connection") return "جارٍ الاتصال بالسيرفر...";
  if (step === "auth") return "جارٍ التحقق من الجلسة...";
  return "جارٍ تجهيز كاشير...";
}

export function bootRetryVisible(elapsedMs: number, thresholdMs = 8000): boolean {
  return elapsedMs >= thresholdMs;
}

export type LoadingVariant = "list" | "details" | "form" | "summary";

export function skeletonCount(variant: LoadingVariant): number {
  if (variant === "summary") return 1;
  if (variant === "details") return 3;
  if (variant === "form") return 4;
  return 6;
}

/** Pure state machine for "show after delay, keep for min duration". */
export type DelayedFlagState = {
  visible: boolean;
  startedAt: number | null;
};

export function initialDelayedFlagState(): DelayedFlagState {
  return { visible: false, startedAt: null };
}

export type DelayedFlagEvent =
  | { type: "start"; now: number; delayMs?: number }
  | { type: "delayElapsed"; now: number }
  | { type: "stop"; now: number; minVisibleMs?: number }
  | { type: "minElapsed" };

export function reduceDelayedFlag(state: DelayedFlagState, event: DelayedFlagEvent): DelayedFlagState {
  if (event.type === "start") {
    if (state.startedAt !== null) return state;
    return { visible: false, startedAt: event.now };
  }
  if (event.type === "delayElapsed") {
    if (state.startedAt === null) return state;
    return { visible: true, startedAt: state.startedAt };
  }
  if (event.type === "stop") {
    if (state.startedAt === null) return state;
    if (!state.visible) return { visible: false, startedAt: null };
    const minVisibleMs = typeof event.minVisibleMs === "number" ? event.minVisibleMs : 300;
    const elapsed = event.now - state.startedAt;
    if (elapsed >= minVisibleMs) return { visible: false, startedAt: null };
    // still visible until min elapsed; mark startedAt as negative sentinel? keep visible and let timer clear.
    return { visible: true, startedAt: state.startedAt };
  }
  if (event.type === "minElapsed") {
    return { visible: false, startedAt: null };
  }
  return state;
}

export function shouldShowSkeleton(input: { loading: boolean; hasData: boolean }): "skeleton" | "overlay" | "none" {
  if (!input.loading) return "none";
  if (input.hasData) return "overlay";
  return "skeleton";
}
