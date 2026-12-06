import { api, type ServerInfo } from "./api";
import { getApiBase, saveServerInfo, setApiBase } from "./connection";

export interface PairDeviceInput {
  code: string;
  name: string;
  serverUrl: string;
}

/** The device token itself never reaches the Renderer: Electron Main keeps it in secure storage. */
export interface PairDeviceResult {
  server: ServerInfo;
  device_id?: number;
  kind?: string;
  name?: string;
}

/**
 * One pairing flow for the first-run connection screen and the auth provider:
 * switch the API base first, pair with the 6-digit code only, then keep the
 * server identity for later connection decisions.
 */
export async function pairDevice(
  input: PairDeviceInput,
): Promise<PairDeviceResult> {
  const previous = getApiBase();
  setApiBase(input.serverUrl);
  try {
    const result = await api<PairDeviceResult>("/devices/pair", {
      method: "POST",
      body: { code: input.code, name: input.name },
    });
    saveServerInfo(result.server);
    return result;
  } catch (error) {
    // A failed attempt must not leave the app pointed at a wrong server.
    setApiBase(previous);
    throw error;
  }
}
