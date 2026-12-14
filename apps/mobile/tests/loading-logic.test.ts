import { describe, expect, it } from "vitest";
import {
  bootRetryVisible,
  bootStatusText,
  bootStep,
  initialDelayedFlagState,
  reduceDelayedFlag,
  shouldShowSkeleton,
  skeletonCount,
} from "../src/ui/loadingLogic";

describe("boot screen", () => {
  it("maps connection/auth status to a single status line", () => {
    expect(bootStep("loading", "loading")).toBe("connection");
    expect(bootStatusText(bootStep("loading", "loading"))).toBe("جارٍ الاتصال بالسيرفر...");
    expect(bootStep("ready", "loading")).toBe("auth");
    expect(bootStatusText(bootStep("ready", "loading"))).toBe("جارٍ التحقق من الجلسة...");
    expect(bootStep("ready", "ready")).toBe("ready");
  });

  it("shows retry only after the threshold", () => {
    expect(bootRetryVisible(7999, 8000)).toBe(false);
    expect(bootRetryVisible(8000, 8000)).toBe(true);
    expect(bootRetryVisible(9000, 8000)).toBe(true);
  });
});

describe("delayed loading flag", () => {
  it("waits for delay then shows, and keeps visible for min duration", () => {
    let s = initialDelayedFlagState();
    s = reduceDelayedFlag(s, { type: "start", now: 0, delayMs: 150 });
    expect(s.visible).toBe(false);
    s = reduceDelayedFlag(s, { type: "delayElapsed", now: 150 });
    expect(s.visible).toBe(true);
    // stop early (before minVisible) keeps visible
    s = reduceDelayedFlag(s, { type: "stop", now: 200, minVisibleMs: 300 });
    expect(s.visible).toBe(true);
    s = reduceDelayedFlag(s, { type: "minElapsed" });
    expect(s.visible).toBe(false);
  });

  it("does not show when stopped before delay elapses", () => {
    let s = initialDelayedFlagState();
    s = reduceDelayedFlag(s, { type: "start", now: 0, delayMs: 150 });
    s = reduceDelayedFlag(s, { type: "stop", now: 100, minVisibleMs: 300 });
    expect(s).toEqual({ visible: false, startedAt: null });
  });
});

describe("skeleton choice", () => {
  it("uses skeleton only for initial load without data", () => {
    expect(shouldShowSkeleton({ loading: true, hasData: false })).toBe("skeleton");
    expect(shouldShowSkeleton({ loading: true, hasData: true })).toBe("overlay");
    expect(shouldShowSkeleton({ loading: false, hasData: true })).toBe("none");
  });

  it("returns stable skeleton counts by variant", () => {
    expect(skeletonCount("list")).toBe(6);
    expect(skeletonCount("details")).toBe(3);
    expect(skeletonCount("form")).toBe(4);
    expect(skeletonCount("summary")).toBe(1);
  });
});
