/** @type {import('tailwindcss').Config} */
export default {
  content: ["./src/renderer/index.html", "./src/renderer/src/**/*.{ts,tsx}"],
  theme: {
    extend: {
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
    },
  },
  plugins: [],
};
