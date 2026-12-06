import fs from "node:fs";
import path from "node:path";

/**
 * Secrets are only ever written encrypted. There is deliberately no plaintext
 * fallback: when the OS cipher is unavailable the store refuses to write.
 * The cipher is injected so Windows (or a service account) can supply its own.
 */
export type SecretName = "deviceToken" | "localSetupToken";
const NAMES: readonly SecretName[] = ["deviceToken", "localSetupToken"];

export interface SecretCipher {
  isAvailable(): Promise<boolean>;
  encrypt(plain: string): Promise<Buffer>;
  decrypt(data: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}

export interface SecretStore {
  available(): Promise<boolean>;
  get(name: SecretName): Promise<string | undefined>;
  /** Writes, reads back and verifies before replacing any previous value. */
  set(name: SecretName, value: string): Promise<void>;
  delete(name: SecretName): Promise<void>;
}

export type SecretStoreErrorCode = "UNAVAILABLE" | "WRITE_FAILED" | "DECRYPT_FAILED";

export class SecretStoreError extends Error {
  readonly code: SecretStoreErrorCode;
  constructor(code: SecretStoreErrorCode, message: string) {
    super(message);
    this.name = "SecretStoreError";
    this.code = code;
  }
}

function assertName(name: string): asserts name is SecretName {
  if (!NAMES.includes(name as SecretName)) throw new Error("unknown secret name");
}

export function createSecretStore(dir: string, cipher: SecretCipher): SecretStore {
  const fileFor = (name: SecretName): string => path.join(dir, `cashier-secret-${name}.enc`);

  async function available(): Promise<boolean> {
    try {
      return await cipher.isAvailable();
    } catch {
      return false;
    }
  }

  async function set(name: SecretName, value: string): Promise<void> {
    assertName(name);
    if (!(await available()))
      throw new SecretStoreError("UNAVAILABLE", "التخزين الآمن غير متاح على هذا الجهاز");
    const file = fileFor(name);
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      const encrypted = await cipher.encrypt(value);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(tmp, encrypted, { mode: 0o600 });
      const back = await cipher.decrypt(fs.readFileSync(tmp));
      if (back.result !== value) throw new Error("verification mismatch");
      fs.renameSync(tmp, file);
    } catch {
      fs.rmSync(tmp, { force: true });
      throw new SecretStoreError("WRITE_FAILED", "تعذر حفظ المفتاح بأمان والتحقق منه");
    }
  }

  async function get(name: SecretName): Promise<string | undefined> {
    assertName(name);
    const file = fileFor(name);
    let data: Buffer;
    try {
      data = fs.readFileSync(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw new SecretStoreError("DECRYPT_FAILED", "تعذر قراءة ملف المفتاح المشفر");
    }
    let decrypted: { result: string; shouldReEncrypt: boolean };
    try {
      decrypted = await cipher.decrypt(data);
    } catch {
      // The encrypted file is left untouched so access can be restored later.
      throw new SecretStoreError("DECRYPT_FAILED", "تعذر فك تشفير المفتاح المخزن");
    }
    if (decrypted.shouldReEncrypt) {
      try {
        await set(name, decrypted.result);
      } catch {
        /* best effort: the current value still works */
      }
    }
    return decrypted.result;
  }

  async function remove(name: SecretName): Promise<void> {
    assertName(name);
    fs.rmSync(fileFor(name), { force: true });
  }

  return { available, get, set, delete: remove };
}
