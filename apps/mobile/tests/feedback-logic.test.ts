import { describe, expect, it } from "vitest";
import {
  createToast,
  dismissToast,
  enqueueToast,
  normalizeConfirmOptions,
} from "../src/ui/feedbackLogic";

describe("toast queue", () => {
  it("creates toast with defaults and safe tone fallback", () => {
    const t = createToast({ message: "hi" }, 1000, 1);
    expect(t).toEqual({ id: "t-1000-1", message: "hi", tone: "info", durationMs: 3000 });
    expect(createToast({ message: "x", tone: "success", durationMs: 5000 }, 1, 2).tone).toBe("success");
    expect(createToast({ message: "x", tone: "wat" as any }, 1, 3).tone).toBe("info");
  });

  it("enqueues and caps queue", () => {
    const a = createToast({ message: "a" }, 1, 1);
    const b = createToast({ message: "b" }, 1, 2);
    const c = createToast({ message: "c" }, 1, 3);
    const d = createToast({ message: "d" }, 1, 4);
    expect(enqueueToast([], a).map((t) => t.id)).toEqual(["t-1-1"]);
    expect(enqueueToast([a, b, c], d, 3).map((t) => t.id)).toEqual(["t-1-2", "t-1-3", "t-1-4"]);
  });

  it("dismisses by id", () => {
    const a = createToast({ message: "a" }, 1, 1);
    const b = createToast({ message: "b" }, 1, 2);
    expect(dismissToast([a, b], a.id)).toEqual([b]);
    expect(dismissToast([a, b], "missing")).toEqual([a, b]);
  });
});

describe("confirm options", () => {
  it("normalizes defaults and tone", () => {
    expect(normalizeConfirmOptions({ title: "T", message: "M", confirmLabel: "Ok" })).toEqual({
      title: "T",
      message: "M",
      confirmLabel: "Ok",
      cancelLabel: "إلغاء",
      tone: "primary",
    });
    expect(normalizeConfirmOptions({ title: "T", message: "M", confirmLabel: "Del", tone: "danger", cancelLabel: "No" }).tone).toBe("danger");
  });
});
