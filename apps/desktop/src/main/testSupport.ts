import type { SecretCipher, SecretName, SecretStore } from "./secretStore.js";

/** Reversible stand-in cipher for tests: the stored bytes never equal the plaintext. */
export function fakeCipher(
  options: { available?: boolean; corruptEncrypt?: boolean; failDecrypt?: boolean } = {},
): SecretCipher {
  return {
    isAvailable: async () => options.available ?? true,
    encrypt: async (plain) =>
      Buffer.from(`ENC:${Buffer.from(options.corruptEncrypt ? `${plain}x` : plain).toString("base64")}`),
    decrypt: async (data) => {
      if (options.failDecrypt) throw new Error("cannot decrypt");
      const text = data.toString();
      if (!text.startsWith("ENC:")) throw new Error("bad blob");
      return { result: Buffer.from(text.slice(4), "base64").toString(), shouldReEncrypt: false };
    },
  };
}

export function memoryStore(
  options: { available?: boolean; failSet?: boolean; initial?: Partial<Record<SecretName, string>> } = {},
): SecretStore & { values: Map<SecretName, string>; setCalls: number } {
  const values = new Map<SecretName, string>(
    Object.entries(options.initial ?? {}) as Array<[SecretName, string]>,
  );
  const store = {
    values,
    setCalls: 0,
    available: async () => options.available ?? true,
    get: async (name: SecretName) => values.get(name),
    set: async (name: SecretName, value: string) => {
      store.setCalls += 1;
      if (options.failSet || options.available === false) throw new Error("store write failed");
      values.set(name, value);
    },
    delete: async (name: SecretName) => {
      values.delete(name);
    },
  };
  return store;
}
