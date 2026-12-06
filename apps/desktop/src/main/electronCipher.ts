import { safeStorage } from "electron";
import type { SecretCipher } from "./secretStore.js";

/**
 * macOS: the key lives in the user's Keychain ("<app> Safe Storage"), so data
 * encrypted here is readable only by this user on this Mac. Windows needs its
 * own cipher for the account that runs Cashier; do not assume this one transfers.
 */
export const electronCipher: SecretCipher = {
  isAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
  encrypt: (plain) => safeStorage.encryptStringAsync(plain),
  decrypt: (data) => safeStorage.decryptStringAsync(data),
};
