import { describe, expect, it } from "vitest";
import { colors } from "../theme/tokens";
import { normalizeSummaryCells, resolveSummaryTone } from "./summaryStrip";

describe("resolveSummaryTone", () => {
  it("falls back to brand when tone is missing", () => {
    expect(resolveSummaryTone(undefined, 3)).toBe(colors.brand);
  });

  it("falls back to brand when tone is empty", () => {
    expect(resolveSummaryTone("", 3)).toBe(colors.brand);
  });

  it("keeps an explicit tone", () => {
    expect(resolveSummaryTone(colors.green, 5)).toBe(colors.green);
  });

  it("uses gray for a real zero count even when tone is present", () => {
    expect(resolveSummaryTone(colors.red, 0)).toBe(colors.gray);
  });

  it("keeps tone when count is undefined (loading state)", () => {
    expect(resolveSummaryTone(colors.navy, undefined)).toBe(colors.navy);
  });
});

describe("normalizeSummaryCells", () => {
  it("drops undefined/null and incomplete cells", () => {
    const cells = normalizeSummaryCells([
      undefined,
      null,
      { key: "", label: "x", value: "1" },
      { key: "ok", label: "", value: "1" },
      { key: "ok2", label: "x", value: "" },
      { key: "good", label: "الهواتف", value: "—", count: undefined, tone: undefined },
    ]);

    expect(cells).toEqual([
      { key: "good", label: "الهواتف", value: "—", count: undefined, tone: undefined },
    ]);
  });

  it("keeps valid cells in order (loading/null summary values are allowed)", () => {
    const cells = normalizeSummaryCells([
      { key: "a", label: "المتاح", value: "…", count: undefined, tone: undefined },
      { key: "b", label: "الإجمالي", value: "0", count: 0, tone: colors.navy, selected: true },
    ]);

    expect(cells.map((c) => c.key)).toEqual(["a", "b"]);
    expect(cells[1]?.selected).toBe(true);
  });
});
