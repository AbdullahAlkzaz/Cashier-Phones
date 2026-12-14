export const desktopTheme = {
  fontFamily: {
    sans: ['"IBM Plex Sans Arabic"', "Cairo", "Segoe UI", "Tahoma", "sans-serif"],
  },
  colors: {
    brand: { DEFAULT: "#2F55D4", dark: "#2447B8", soft: "#EEF2FF" },
    navy: { DEFAULT: "#0f1d35", light: "#18294a" },
    surface: "#F6F7FB",
    line: "#D5DBE9",
  },
  borderRadius: { xl: "12px" },
} as const;

export const colors = {
  brand: desktopTheme.colors.brand.DEFAULT,
  brandDark: desktopTheme.colors.brand.dark,
  brandSoft: desktopTheme.colors.brand.soft,
  navy: desktopTheme.colors.navy.DEFAULT,
  navyLight: desktopTheme.colors.navy.light,
  surface: desktopTheme.colors.surface,
  line: desktopTheme.colors.line,
  white: "#FFFFFF",
  text: "#152238",
  muted: "#64748B",
  green: "#16803C",
  greenSoft: "#E8F6ED",
  red: "#C62828",
  redSoft: "#FDECEC",
  amber: "#B45309",
  amberSoft: "#FEF3C7",
  amberBorder: "#FDE68A",
  blue: "#2563EB",
  blueSoft: "#DBEAFE",
  sky: "#0369A1",
  skySoft: "#F0F9FF",
  orange: "#C2410C",
  orangeSoft: "#FFEDD5",
  deepGreen: "#166534",
  deepGreenSoft: "#DCFCE7",
  gray: "#6B7280",
  graySoft: "#F3F4F6",
  lineSoft: "#E4E9F2",
} as const;

/** Same palette as the desktop price chart. */
export const chartPalette = {
  listed: "#2F55D4",
  cost: "#9FB6F2",
  actual: "#6C8CEB",
  grid: "#E3E7F1",
  label: "#667089",
} as const;

export const statusColors = {
  available: { fg: colors.green, bg: colors.greenSoft, label: "متاح" },
  low: { fg: colors.amber, bg: colors.amberSoft, label: "منخفض" },
  out: { fg: colors.red, bg: colors.redSoft, label: "نفد" },
  in_progress: { fg: colors.blue, bg: colors.blueSoft, label: "جارٍ" },
  received: { fg: colors.sky, bg: colors.skySoft, label: "مستلم" },
  canceled: { fg: colors.gray, bg: colors.graySoft, label: "ملغى" },
  working: { fg: colors.orange, bg: colors.orangeSoft, label: "تحت الصيانة" },
  delivered: { fg: colors.deepGreen, bg: colors.deepGreenSoft, label: "مسلّم" },
  cancelled: { fg: colors.red, bg: colors.redSoft, label: "ملغاة" },
} as const;

export const radii = {
  card: 20,
  input: 14,
  pill: 999,
  button: 999,
  badge: 10,
  sm: 8,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 14,
  xl: 16,
  xxl: 20,
  xxxl: 24,
} as const;

export const typeScale = {
  header: { fontSize: 20, lineHeight: 28, fontWeight: "800" as const },
  title: { fontSize: 18, lineHeight: 26, fontWeight: "800" as const },
  section: { fontSize: 16, lineHeight: 22, fontWeight: "700" as const },
  body: { fontSize: 14, lineHeight: 20, fontWeight: "500" as const },
  secondary: { fontSize: 12, lineHeight: 18, fontWeight: "500" as const },
  label: { fontSize: 13, lineHeight: 18, fontWeight: "600" as const },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: "600" as const },
} as const;

export const controlHeight = {
  chip: 40,
  row: 44,
  button: 48,
  buttonDense: 44,
} as const;

export const skeletonColors = {
  base: "#E7EBF3",
  highlight: "#F7F8FC",
} as const;

/** Soft static background blobs (no blur/animation). Used by AppBackground only.
 *  Two soft blue spots (overlapping circles), reaching ~35-40% down the screen, fading gradually.
 */
export const appBackground = {
  base: "#FCFDFF",
  blobs: [
    // Right spot (main, overlaps)
    { top: -140, right: -120, size: 520, color: "rgba(47, 85, 212, 0.050)" },
    { top: 20, right: -30, size: 420, color: "rgba(96, 165, 250, 0.038)" },
    { top: 140, right: 60, size: 320, color: "rgba(147, 197, 253, 0.024)" },
    // Left spot (softer, overlaps)
    { top: -100, left: -140, size: 460, color: "rgba(96, 165, 250, 0.042)" },
    { top: 100, left: -20, size: 340, color: "rgba(147, 197, 253, 0.026)" },
  ],
} as const;
