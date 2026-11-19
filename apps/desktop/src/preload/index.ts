import { contextBridge } from "electron";

function argumentValue(name: string, fallback: string): string {
  const prefix = `--${name}=`;
  return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length) ?? fallback;
}

// Minimal whitelisted surface. No Node APIs are exposed to the UI.
contextBridge.exposeInMainWorld("cashier", {
  apiBase: argumentValue("cashier-api", process.env.CASHIER_API ?? "http://127.0.0.1:4800"),
  deviceName: process.env.CASHIER_DEVICE_NAME ?? "كاشير",
  accessKey: process.env.CASHIER_ACCESS_KEY ?? "",
  localSetupToken: argumentValue("cashier-local-setup-token", process.env.CASHIER_LOCAL_SETUP_TOKEN ?? ""),
});
