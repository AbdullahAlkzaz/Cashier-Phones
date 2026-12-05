import { describe, expect, it } from "vitest";
import { contentBottomPadding, layout } from "../src/theme/layout";
import { controlHeight, radii, spacing, typeScale } from "../src/theme/tokens";

describe("contentBottomPadding", () => {
  it("computes padding from insets, tab bar, sticky bar, and FAB", () => {
    expect(
      contentBottomPadding({
        bottomInset: 24,
        tabBarHeight: 60,
        stickyBarHeight: 56,
        fabHeight: 0,
        extraGap: 8,
      }),
    ).toBe(24 + 60 + 12 + 56 + 8);
  });

  it("uses max of sticky bar and FAB", () => {
    expect(
      contentBottomPadding({
        bottomInset: 0,
        tabBarHeight: 60,
        stickyBarHeight: 0,
        fabHeight: 48,
        extraGap: 8,
      }),
    ).toBe(0 + 60 + 12 + 48 + 8);
  });

  it("uses defaults from layout constants", () => {
    expect(contentBottomPadding({ bottomInset: 10 })).toBe(
      10 + layout.tabBarHeight + layout.tabBarBottomMargin + 0 + layout.contentGap,
    );
  });
});

describe("layout scale tokens", () => {
  it("keeps type scale within the stated ranges", () => {
    expect(typeScale.body.fontSize).toBe(14);
    expect(typeScale.secondary.fontSize).toBe(12);
    expect(typeScale.section.fontSize).toBe(16);
    expect(typeScale.title.fontSize).toBe(18);
    expect(typeScale.header.fontSize).toBe(20);
  });

  it("keeps radii and spacing within the stated ranges", () => {
    expect(radii.card).toBe(20);
    expect(spacing.sm).toBe(8);
    expect(layout.cardPadding).toBeGreaterThanOrEqual(12);
    expect(layout.cardPadding).toBeLessThanOrEqual(14);
    expect(layout.screenPaddingHorizontal).toBeGreaterThanOrEqual(14);
    expect(layout.screenPaddingHorizontal).toBeLessThanOrEqual(16);
  });

  it("keeps control heights within the stated ranges", () => {
    expect(controlHeight.chip).toBeGreaterThanOrEqual(40);
    expect(controlHeight.chip).toBeLessThanOrEqual(44);
    expect(controlHeight.row).toBeGreaterThanOrEqual(40);
    expect(controlHeight.row).toBeLessThanOrEqual(44);
    expect(controlHeight.button).toBeGreaterThanOrEqual(44);
    expect(controlHeight.button).toBeLessThanOrEqual(48);
  });

  it("sets tab bar to the stated size", () => {
    expect(layout.tabBarHeight).toBe(60);
    expect(layout.tabBarIconSize).toBe(22);
  });
});

describe("font scaling cap", () => {
  it("caps maxFontSizeMultiplier at 1.15 in shared layout constant", () => {
    expect(layout.maxFontSizeMultiplier).toBe(1.15);
  });
});
