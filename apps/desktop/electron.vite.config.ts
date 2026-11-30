import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

function emitServerMigrations(): Plugin {
  const migrationsDir = path.resolve(__dirname, "../server/src/db/migrations");
  return {
    name: "cashier-server-migrations",
    generateBundle() {
      if (!fs.existsSync(migrationsDir)) throw new Error(`Migrations directory not found: ${migrationsDir}`);
      const files = fs.readdirSync(migrationsDir).filter((file) => file.endsWith(".sql")).sort();
      if (!files.length) throw new Error(`No SQL migrations found: ${migrationsDir}`);
      for (const file of files) {
        this.emitFile({ type: "asset", fileName: `migrations/${file}`, source: fs.readFileSync(path.join(migrationsDir, file), "utf8") });
      }
    },
  };
}

export default defineConfig({
  // The workspace package points to TypeScript source. Keep it inside the
  // Main bundle so Electron does not ask Node to resolve extensionless `.ts`
  // imports at runtime (`./money`, `./tax`, ...).
  main: {
    plugins: [
      emitServerMigrations(),
      externalizeDepsPlugin({
        exclude: ["@cashier/shared"],
        // Keep the native addon in its package so its platform prebuild is
        // resolved by Node instead of from the generated out/main directory.
        include: ["better-sqlite3", "@node-rs/argon2", "sharp", "@resvg/resvg-js"],
      }),
    ],
    build: {
      // The server runs in an Electron utilityProcess. Keep both entry points
      // in out/main so migrations remain at out/main/migrations for both.
      rolldownOptions: {
        input: {
          index: path.resolve(__dirname, "src/main/index.ts"),
          server: path.resolve(__dirname, "src/main/serverProcess.ts"),
        },
        output: {
          entryFileNames: "[name].js",
          chunkFileNames: "chunks/[name]-[hash].js",
        },
      },
    },
  },
  preload: { plugins: [externalizeDepsPlugin()] },
  renderer: {
    plugins: [react()],
    // Some environments deny IPv6 loopback (`::1`) for the dev renderer.
    // Keep the development server local without changing the embedded API host.
    server: { host: "127.0.0.1" },
  },
});
