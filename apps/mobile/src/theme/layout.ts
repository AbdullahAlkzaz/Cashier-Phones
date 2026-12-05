export const layout = {
  tabBarHeight: 60,
  tabBarIconSize: 22,
  tabBarBottomMargin: 12,
  tabBarHorizontalMargin: 12,
  stickyBarHeight: 56,
  fabSize: 0,
  contentGap: 8,
  screenPaddingHorizontal: 14,
  screenPaddingTop: 12,
  cardPadding: 14,
  maxFontSizeMultiplier: 1.15,
} as const;

export interface ContentPaddingInput {
  bottomInset: number;
  tabBarHeight?: number;
  stickyBarHeight?: number;
  fabHeight?: number;
  extraGap?: number;
}

export function contentBottomPadding(input: ContentPaddingInput): number {
  const tabBar = input.tabBarHeight ?? layout.tabBarHeight;
  const sticky = input.stickyBarHeight ?? 0;
  const fab = input.fabHeight ?? 0;
  const gap = input.extraGap ?? layout.contentGap;
  const floating = Math.max(sticky, fab);
  return input.bottomInset + tabBar + layout.tabBarBottomMargin + floating + gap;
}
