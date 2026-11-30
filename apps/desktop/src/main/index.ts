import { app, BrowserWindow, dialog, shell } from "electron";
import path from "node:path";
import { startServer, stopServer, type ServerRuntime } from "../../../server/src/runtime.js";
import { loadOrCreateLocalSetupToken } from "./localToken.js";

let mainWindow: BrowserWindow | undefined;
let runtime: ServerRuntime | undefined;
let quitting = false;
let quitPromise: Promise<void> | undefined;
let localSetupToken = "";

function createWindow(apiBase = process.env.CASHIER_API ?? "http://127.0.0.1:4800"): void {
  if (mainWindow) return;
  const win = new BrowserWindow({
    width: 1366,
    height: 768,
    minWidth: 1100,
    minHeight: 650,
    title: "Cashier",
    backgroundColor: "#f4f7fb",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: [`--cashier-api=${apiBase}`, `--cashier-local-setup-token=${localSetupToken}`],
    },
  });
  mainWindow = win;
  win.on("closed", () => { mainWindow = undefined; });

  // Block navigation away from the app and any new windows.
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith("http://localhost:") && !url.startsWith("file://")) e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(path.join(__dirname, "../renderer/index.html"));
}

async function boot(): Promise<void> {
  const dataDir = app.isPackaged
    ? path.join(app.getPath("userData"), "data")
    : process.env.CASHIER_DATA_DIR ?? path.resolve("./data");
  localSetupToken = loadOrCreateLocalSetupToken(app.getPath("userData"));
  runtime = await startServer({ dataDir, localSetupToken });
  process.env.CASHIER_API ??= runtime.address;
  process.env.CASHIER_LOCAL_SETUP_TOKEN = localSetupToken;
  console.log(`Cashier embedded server on ${runtime.address}`);
  createWindow(runtime.address);
}

function handleStartupFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : "unknown startup error";
  console.error("Cashier embedded server startup failed:", message);
  dialog.showErrorBox("تعذر تشغيل Cashier", "تعذر تشغيل خادم النظام. لن يتم فتح الواجهة. راجع سجل التشغيل ثم حاول مرة أخرى.");
  app.exit(1);
}

function requestQuit(): void {
  if (quitPromise) return;
  quitPromise = stopServer().finally(() => { app.quit(); });
}

// One instance only (two cashier windows on one PC would be confusing).
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.whenReady().then(boot).catch(handleStartupFailure);
  app.on("before-quit", (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    requestQuit();
  });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
  app.on("activate", () => { if (runtime && !mainWindow) createWindow(runtime.address); });
}
