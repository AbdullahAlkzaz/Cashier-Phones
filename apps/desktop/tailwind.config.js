/** @type {import('tailwindcss').Config} */
export default {
  content: ["./src/renderer/index.html", "./src/renderer/src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: { sans: ["Cairo", "Segoe UI", "Tahoma", "sans-serif"] },
      colors: {
        brand: { DEFAULT: "#2563eb", dark: "#1d4ed8", soft: "#eff4ff" },
        navy: { DEFAULT: "#0f1d35", light: "#18294a" },
      },
      borderRadius: { xl: "12px" },
    },
  },
  plugins: [],
};
