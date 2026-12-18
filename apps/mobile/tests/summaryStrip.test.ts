import { describe, expect, it } from "vitest";
import { normalizeSummaryCells, resolveSummaryTone } from "../src/inventory/summaryStrip";
import { colors } from "../src/theme/tokens";

describe("summaryStrip logic", () => {
  it("keeps the old text path valid (normalize unchanged)", () => {
    const cells = normalizeSummaryCells([
      { key: "a", label: "منتجات", value: "12" },
      { key: "b", label: "قيمة", value: "1,234.00 ج.م", valuePiasters: 123400 },
      null,
      { key: "", label: "bad", value: "x" },
    ]);
    expect(cells.map((c) => c.key)).toEqual(["a", "b"]);
    expect(cells[1]?.value).toBe("1,234.00 ج.م");
    expect(cells[1]?.valuePiasters).toBe(123400);
  });

  it("keeps zero tone gray", () => {
    expect(resolveSummaryTone(colors.red, 0)).toBe(colors.gray);
    expect(resolveSummaryTone(undefined, 0)).toBe(colors.gray);
  });

  it("uses tone when count is non-zero and falls back to brand", () => {
    expect(resolveSummaryTone(colors.red, 5)).toBe(colors.red);
    expect(resolveSummaryTone(undefined, 5)).toBe(colors.brand);
  });
});
