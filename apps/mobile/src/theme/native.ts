import { Platform } from "react-native";
import { desktopTheme } from "./tokens";

export const fontFamily = {
  // Use the font already in the app; desktop values kept as tokens for parity checks.
  sans: Platform.select({ ios: "System", android: "sans-serif", default: "System" }),
  desktopSans: desktopTheme.fontFamily.sans,
} as const;

export const elevation = {
  card: Platform.select({
    ios: {
      shadowColor: "#0f1d35",
      shadowOpacity: 0.06,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 4 },
    },
    android: { elevation: 1 },
    default: {},
  }),
  floating: Platform.select({
    ios: {
      shadowColor: "#0f1d35",
      shadowOpacity: 0.14,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 8 },
    },
    android: { elevation: 8 },
    default: {},
  }),
} as const;
