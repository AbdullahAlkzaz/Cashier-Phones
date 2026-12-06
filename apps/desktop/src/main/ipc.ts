import { ipcMain } from "electron";
import type { IpcMainEvent, IpcMainInvokeEvent, WebContents } from "electron";
import { CHANNELS, type AuthState, type BridgeResponse } from "../shared/bridge.js";
import type { ApiBridge } from "./apiBridge.js";
import { isTrustedSender } from "./ipcGuard.js";

const EMPTY_STATE: AuthState = { session: false, owner: false, device: false };
const UNTRUSTED: BridgeResponse = {
  ok: false,
  status: 0,
  error: { code: "UNTRUSTED_SENDER", message_ar: "طلب غير مسموح" },
};

export interface IpcOptions {
  bridge: ApiBridge;
  getTrustedContents: () => WebContents | undefined;
  isTrustedUrl: (url: string) => boolean;
}

/**
 * The only IPC the Renderer can reach. Every handler checks the sender window,
 * that it is the top frame and that its URL is the app's own page.
 */
export function registerCashierIpc(options: IpcOptions): void {
  const { bridge, getTrustedContents, isTrustedUrl } = options;
  const trusted = (event: IpcMainEvent | IpcMainInvokeEvent): boolean =>
    isTrustedSender(
      {
        webContentsId: event.sender.id,
        frameUrl: event.senderFrame?.url,
        isMainFrame: event.senderFrame ? event.senderFrame.parent === null : false,
      },
      { webContentsId: getTrustedContents()?.id, isTrustedUrl },
    );

  ipcMain.handle(CHANNELS.request, (event, raw: unknown) =>
    trusted(event) ? bridge.request(raw) : UNTRUSTED,
  );
  ipcMain.on(CHANNELS.cancel, (event, id: unknown) => {
    if (trusted(event) && typeof id === "string") bridge.cancel(id);
  });
  ipcMain.handle(CHANNELS.setServerAddress, (event, address: unknown) => {
    if (!trusted(event) || typeof address !== "string") return false;
    try {
      bridge.setServerAddress(address);
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.handle(CHANNELS.clearOwner, (event) => {
    if (trusted(event)) bridge.clearOwner();
  });
  ipcMain.handle(CHANNELS.clearAuth, (event) => {
    if (trusted(event)) bridge.clearAuth();
  });
  // Booleans only, read once by the preload at start-up, so the sender check is the window itself.
  ipcMain.on(CHANNELS.authStateSync, (event) => {
    event.returnValue = event.sender.id === getTrustedContents()?.id ? bridge.state() : EMPTY_STATE;
  });
}
