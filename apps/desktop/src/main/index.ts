import { app, BrowserWindow, dialog, shell, utilityProcess } from "electron";
import type { UtilityProcess, WebContents } from "electron";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { CHANNELS, type AuthState } from "../shared/bridge.js";
import { ApiBridge } from "./apiBridge.js";
import { electronCipher } from "./electronCipher.js";
import { registerCashierIpc } from "./ipc.js";
import { createTrustedUrlMatcher } from "./ipcGuard.js";
import { migrateLegacyRendererTokens, type LegacyStorage } from "./legacyMigration.js";
import { loadOrCreateLocalSetupToken } from "./localToken.js";
import { createSecretStore, SecretStoreError, type SecretStore } from "./secretStore.js";
import {
  describeServerExit,
  MAX_SERVER_RESTARTS,
  parseServerMessage,
  shouldRestartServer,
} from "./serverProtocol.js";

const WAITING_HTML = `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>Cashier</title><style>html,body{height:100%;margin:0;background:#f4f7fb;font-family:Cairo,Tahoma,Arial,sans-serif;color:#0f172a}main{height:100%;display:flex;align-items:center;justify-content:center}section{background:#fff;border:1px solid #e2e8f0;border-radius:18px;padding:36px 48px;text-align:center;box-shadow:0 12px 30px rgba(15,23,42,.06)}h1{font-size:20px;margin:16px 0 8px}p{margin:0;color:#64748b}.spin{width:38px;height:38px;margin:auto;border:4px solid #dbeafe;border-top-color:#2563eb;border-radius:50%;animation:s .8s linear infinite}@keyframes s{to{transform:rotate(360deg)}}</style><body><main><section><div class="spin"></div><h1>جارٍ تشغيل Cashier</h1><p>الخادم يبدأ قبل فتح الواجهة. انتظر قليلاً…</p></section></main></body></html>`;

let mainWindow: BrowserWindow | undefined;
let waitingWindow: BrowserWindow | undefined;
let serverProcess: UtilityProcess | undefined;
let serverAddress = "";
let lanAddress = "";
let dataDir = "";
let localSetupToken = "";
let secretStore: SecretStore | undefined;
let bridge: ApiBridge | undefined;
let quitting = false;
let quitPromise: Promise<void> | undefined;
let intentionalServerStop = false;
let restartAttempts = 0;
let lastServerError = "";
let restartTimer: ReturnType<typeof setTimeout> | undefined;

/** The Renderer is trusted only at the Vite dev origin (development) or the bundled index.html. */
const isTrustedRendererUrl = createTrustedUrlMatcher({
  devServerUrl: process.env.ELECTRON_RENDERER_URL,
  indexFileUrl: pathToFileURL(path.join(__dirname, "../renderer/index.html")).href,
});

function createBrowserWindow(onClosed?: () => void): BrowserWindow {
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
      // Only the non-secret server address. No token or key is ever passed on the command line.
      additionalArguments: [`--cashier-api=${process.env.CASHIER_API ?? ""}`],
    },
  });
  win.on("closed", () => onClosed?.());
  // Block navigation away from the app and any new windows.
  win.webContents.on("will-navigate", (event, url) => {
    if (
      !url.startsWith("http://localhost:") &&
      !url.startsWith("http://127.0.0.1:") &&
      !url.startsWith("file://") &&
      !url.startsWith("data:")
    )
      event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  return win;
}

function emitAuthState(state: AuthState): void {
  const contents = mainWindow?.webContents;
  if (contents && !contents.isDestroyed()) contents.send(CHANNELS.authStateEvent, state);
}

/** Reads/removes the old Renderer-side token copies through fixed, constant scripts. */
function rendererStorage(contents: WebContents): LegacyStorage {
  const areaName = (area: "local" | "session"): string =>
    area === "local" ? "localStorage" : "sessionStorage";
  return {
    read: async (key, area) => {
      const value: unknown = await contents.executeJavaScript(
        `(() => { try { return ${areaName(area)}.getItem(${JSON.stringify(key)}); } catch (e) { return null; } })()`,
      );
      return typeof value === "string" ? value : null;
    },
    remove: async (key, area) => {
      await contents.executeJavaScript(
        `(() => { try { ${areaName(area)}.removeItem(${JSON.stringify(key)}); } catch (e) {} return true; })()`,
      );
    },
  };
}

/**
 * API requests wait until the device token has been moved out of localStorage,
 * so the first request after an upgrade cannot look "unpaired".
 */
function holdBridgeUntilMigrated(win: BrowserWindow): void {
  const contents = win.webContents;
  const store = secretStore;
  if (!bridge || !store) return;
  const gate = new Promise<void>((resolve, reject) => {
    contents.once("dom-ready", () => {
      if (!isTrustedRendererUrl(contents.getURL())) {
        resolve();
        return;
      }
      void migrateLegacyRendererTokens(store, rendererStorage(contents))
        .then(() => bridge?.reloadDevice())
        .then(() => resolve(), reject);
    });
    contents.once("did-fail-load", () => resolve());
  });
  bridge.holdUntil(gate);
}

function showWaitingWindow(): void {
  if (mainWindow) {
    mainWindow.close();
    mainWindow = undefined;
  }
  if (!waitingWindow) {
    waitingWindow = createBrowserWindow(() => {
      waitingWindow = undefined;
    });
    void waitingWindow.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(WAITING_HTML)}`,
    );
  }
}

function showAppWindow(address: string): void {
  serverAddress = address;
  process.env.CASHIER_API = address; // non-secret; the preload reads it from argv
  if (waitingWindow) {
    waitingWindow.close();
    waitingWindow = undefined;
  }
  if (!mainWindow) {
    mainWindow = createBrowserWindow(() => {
      mainWindow = undefined;
    });
    holdBridgeUntilMigrated(mainWindow);
  }
  if (process.env.ELECTRON_RENDERER_URL)
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
}

function handleStartupFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error("Cashier server startup failed:", message);
  dialog.showErrorBox(
    "تعذر تشغيل Cashier",
    "تعذر تشغيل خادم النظام. لن يتم فتح الواجهة. راجع سجل التشغيل ثم حاول مرة أخرى.",
  );
  app.exit(1);
}

function handleSecretStoreFailure(error: SecretStoreError): void {
  console.error("Cashier secure storage failed:", error.code);
  dialog.showErrorBox(
    "تعذر فتح التخزين الآمن",
    "لم يتمكن Cashier من الوصول إلى مخزن المفاتيح الآمن في النظام (Keychain على macOS). لم يتم حذف أو تعديل أي مفتاح أو بيانات. اسمح للتطبيق بالوصول إلى Keychain ثم أعد تشغيله.",
  );
  app.exit(1);
}

function startServerProcess(): void {
  lastServerError = "";
  intentionalServerStop = false;
  const child = utilityProcess.fork(path.join(__dirname, "server.js"), [], {
    serviceName: "cashier-server",
    cwd: process.cwd(),
    // Same address, port, DB folder and backup folder as the old in-process runtime.
    // The local token reaches the server through its private environment; the Renderer never sees it.
    env: {
      ...process.env,
      CASHIER_DATA_DIR: dataDir,
      CASHIER_LOCAL_SETUP_TOKEN: localSetupToken,
    },
    stdio: "inherit",
  });
  serverProcess = child;

  child.on("message", (value: unknown) => {
    const message = parseServerMessage(value);
    if (!message) return;
    if (message.type === "ready") {
      restartAttempts = 0;
      lastServerError = "";
      lanAddress = message.address;
      showAppWindow(message.loopbackAddress ?? message.address);
    } else if (message.type === "error") {
      lastServerError = message.message;
      console.error(`Cashier server error: ${message.message}`);
    }
  });
  child.on("error", (type, location, report) => {
    lastServerError = `${type} at ${location}`;
    console.error("Cashier utility process error:", report);
  });
  child.on("exit", (code) => {
    if (serverProcess !== child) return;
    serverProcess = undefined;
    if (quitting || intentionalServerStop) return;
    const reason = describeServerExit(code, lastServerError);
    console.error(reason);
    showWaitingWindow();
    if (
      !shouldRestartServer({
        quitting,
        intentional: intentionalServerStop,
        attempts: restartAttempts,
      })
    ) {
      handleStartupFailure(new Error(reason));
      return;
    }
    restartAttempts += 1;
    console.log(
      `إعادة تشغيل خادم Cashier (المحاولة ${restartAttempts} من ${MAX_SERVER_RESTARTS})`,
    );
    restartTimer = setTimeout(() => {
      restartTimer = undefined;
      if (!quitting) startServerProcess();
    }, 700);
  });
}

async function boot(): Promise<void> {
  dataDir = app.isPackaged
    ? path.join(app.getPath("userData"), "data")
    : process.env.CASHIER_DATA_DIR ?? path.resolve("./data");
  const userData = app.getPath("userData");
  try {
    secretStore = createSecretStore(path.join(userData, "secrets"), electronCipher);
    localSetupToken = await loadOrCreateLocalSetupToken(userData, secretStore);
    bridge = new ApiBridge({
      store: secretStore,
      deviceName: process.env.CASHIER_DEVICE_NAME ?? "كاشير",
      accessKey: process.env.CASHIER_ACCESS_KEY ?? "",
      localSetupToken,
      getEmbeddedAddress: () => serverAddress || undefined,
      getEmbeddedAliases: () => (lanAddress && lanAddress !== serverAddress ? [lanAddress] : []),
      defaultAddress: () => serverAddress || undefined,
      emit: emitAuthState,
    });
    await bridge.init();
  } catch (error) {
    if (error instanceof SecretStoreError) {
      handleSecretStoreFailure(error);
      return;
    }
    throw error;
  }
  registerCashierIpc({
    bridge,
    getTrustedContents: () => mainWindow?.webContents,
    isTrustedUrl: isTrustedRendererUrl,
  });
  showWaitingWindow();
  startServerProcess();
}

function requestQuit(): void {
  if (quitPromise) return;
  quitting = true;
  quitPromise = (async () => {
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = undefined;
    }
    const child = serverProcess;
    if (!child) return;
    intentionalServerStop = true;
    child.postMessage({ type: "shutdown" });
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        if (serverProcess === child) child.kill();
        resolve();
      }, 3000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  })().finally(() => {
    app.quit();
  });
}

// One instance only (two cashier windows on one PC would be confusing).
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.whenReady().then(boot).catch(handleStartupFailure);
  app.on("before-quit", (event) => {
    if (quitting) return;
    event.preventDefault();
    requestQuit();
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("activate", () => {
    if (serverAddress && !mainWindow) showAppWindow(serverAddress);
  });
}
