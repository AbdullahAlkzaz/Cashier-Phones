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
  blue: "#2563EB",
  blueSoft: "#DBEAFE",
  gray: "#6B7280",
  graySoft: "#F3F4F6",
  lineSoft: "#E4E9F2",
} as const;

export const statusColors = {
  available: { fg: colors.green, bg: colors.greenSoft, label: "متاح" },
  low: { fg: colors.amber, bg: colors.amberSoft, label: "منخفض" },
  out: { fg: colors.red, bg: colors.redSoft, label: "نفد" },
  in_progress: { fg: colors.blue, bg: colors.blueSoft, label: "جارٍ" },
  canceled: { fg: colors.gray, bg: colors.graySoft, label: "ملغى" },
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
