import * as SecureStore from "expo-secure-store";
import type { PairServerInfo, Secrets } from "./api";
import type { KeyValueStore } from "./connection";

export const STORAGE_KEYS = {
  accessKey: "cashier.secret.lanKey",
  deviceToken: "cashier.secret.deviceToken",
  sessionToken: "cashier.secret.sessionToken",
  deviceName: "cashier.device.name",
  /** JSON: PairServerInfo (server_id, name, lan_url, remote_url). */
  server: "cashier.device.server",
} as const;

export const secureStore: KeyValueStore & {
  removeItem(key: string): Promise<void>;
} = {
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: (key, value) => SecureStore.setItemAsync(key, value),
  removeItem: (key) => SecureStore.deleteItemAsync(key),
};

export async function getSecrets(): Promise<Secrets> {
  const accessKey = await secureStore.getItem(STORAGE_KEYS.accessKey);
  const deviceToken = await secureStore.getItem(STORAGE_KEYS.deviceToken);
  const sessionToken = await secureStore.getItem(STORAGE_KEYS.sessionToken);
  const deviceName = await secureStore.getItem(STORAGE_KEYS.deviceName);
  return {
    accessKey: accessKey ?? "",
    deviceToken: deviceToken ?? "",
    ...(sessionToken ? { sessionToken } : {}),
    deviceName: deviceName ?? "جوال",
  };
}

export async function savePairing(input: {
  accessKey: string;
  deviceToken: string;
  deviceName: string;
  server?: PairServerInfo;
}): Promise<void> {
  await Promise.all([
    secureStore.setItem(STORAGE_KEYS.accessKey, input.accessKey),
    secureStore.setItem(STORAGE_KEYS.deviceToken, input.deviceToken),
    secureStore.setItem(STORAGE_KEYS.deviceName, input.deviceName),
    input.server
      ? secureStore.setItem(STORAGE_KEYS.server, JSON.stringify(input.server))
      : secureStore.removeItem(STORAGE_KEYS.server),
  ]);
}

export async function setAccessKey(accessKey: string): Promise<void> {
  await secureStore.setItem(STORAGE_KEYS.accessKey, accessKey);
}

export async function setSessionToken(sessionToken: string): Promise<void> {
  await secureStore.setItem(STORAGE_KEYS.sessionToken, sessionToken);
}

export async function clearSession(): Promise<void> {
  await secureStore.removeItem(STORAGE_KEYS.sessionToken);
}

export async function clearPairing(): Promise<void> {
  await Promise.all([
    clearSession(),
    secureStore.removeItem(STORAGE_KEYS.accessKey),
    secureStore.removeItem(STORAGE_KEYS.deviceToken),
    secureStore.removeItem(STORAGE_KEYS.deviceName),
    secureStore.removeItem(STORAGE_KEYS.server),
  ]);
}
