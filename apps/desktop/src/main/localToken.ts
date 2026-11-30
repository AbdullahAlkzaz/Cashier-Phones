import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const TOKEN_FILE = "cashier-local-token";
const TOKEN_RE = /^[a-f0-9]{64}$/;

function readToken(file: string): string {
  const value = fs.readFileSync(file, "utf8").trim();
  if (!TOKEN_RE.test(value))
    throw new Error("ملف التوكن المحلي غير صالح. احذفه وأعد تشغيل Cashier");
  return value;
}

/**
 * The local Electron token identifies the embedded Cashier PC device. It must survive app
 * restarts; otherwise every boot creates another cashier_pc row in the devices table.
 * Stored in Electron userData (outside the shop data folder), owner-readable only.
 */
export function loadOrCreateLocalSetupToken(userDataDir: string): string {
  const file = path.join(userDataDir, TOKEN_FILE);
  try {
    return readToken(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  fs.mkdirSync(userDataDir, { recursive: true });
  const token = randomBytes(32).toString("hex");
  try {
    fs.writeFileSync(file, token, { encoding: "utf8", mode: 0o600, flag: "wx" });
    return token;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return readToken(file);
    throw error;
  }
}
