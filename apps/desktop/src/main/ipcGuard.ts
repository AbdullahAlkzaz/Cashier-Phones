export interface SenderInfo {
  webContentsId: number;
  frameUrl: string | undefined;
  isMainFrame: boolean;
}

export interface TrustPolicy {
  /** The one window that may use the bridge (the app window, never the waiting page). */
  webContentsId: number | undefined;
  isTrustedUrl(url: string): boolean;
}

/** Accepts an IPC call only from the app window's top frame at the app's own URL. */
export function isTrustedSender(sender: SenderInfo, policy: TrustPolicy): boolean {
  if (policy.webContentsId === undefined || sender.webContentsId !== policy.webContentsId)
    return false;
  if (!sender.isMainFrame || !sender.frameUrl) return false;
  return policy.isTrustedUrl(sender.frameUrl);
}

/**
 * In development only the Vite dev server origin is trusted; in a packaged app
 * only the bundled index.html. data: pages, other files and remote sites are not.
 */
export function createTrustedUrlMatcher(options: {
  devServerUrl?: string | undefined;
  indexFileUrl: string;
}): (url: string) => boolean {
  const devOrigin = options.devServerUrl ? new URL(options.devServerUrl).origin : undefined;
  return (url) => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    if (devOrigin) return parsed.origin === devOrigin;
    return parsed.protocol === "file:" && (url.split(/[?#]/)[0] ?? "") === options.indexFileUrl;
  };
}
