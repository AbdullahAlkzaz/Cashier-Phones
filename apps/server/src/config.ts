import path from "node:path";
import os from "node:os";
import net from "node:net";
import { assertNotAppDataPath } from "./db/pathGuard.js";

export interface Config {
  port: number;
  host: string;
  dataDir: string;
  localSetupToken?: string;
}

export function isWildcardHost(host: string): boolean {
  return host === "0.0.0.0" || host === "::" || host === "";
}

function isPrivateLanIpv4(address: string): boolean {
  const octets = address.split(".").map(Number);
  const [first, second] = octets;
  return (
    octets.length === 4 &&
    first !== undefined &&
    second !== undefined &&
    (first === 10 ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168))
  );
}

export function findLanHost(
  interfaces = os.networkInterfaces(),
): string | undefined {
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (
        entry.family !== "IPv4" ||
        entry.internal ||
        !isPrivateLanIpv4(entry.address)
      )
        continue;
      return entry.address;
    }
  }
  return undefined;
}

export function loadConfig(
  env = process.env,
  overrides: Partial<Config> = {},
): Config {
  const requestedHost = overrides.host ?? env.CASHIER_HOST?.trim();
  const host = requestedHost ?? findLanHost();
  if (!host || isWildcardHost(host) || net.isIP(host) === 0) {
    throw new Error(
      "LAN address is required; CASHIER_HOST must be a specific non-wildcard address",
    );
  }
  const dataDir =
    (overrides.dataDir ?? env.CASHIER_DATA_DIR) === ":memory:"
      ? ":memory:"
      : path.resolve(overrides.dataDir ?? env.CASHIER_DATA_DIR ?? "./data");
  assertNotAppDataPath(dataDir, "مجلد البيانات");
  return {
    port: overrides.port ?? Number(env.CASHIER_PORT ?? 4800),
    host,
    dataDir,
    localSetupToken: overrides.localSetupToken ?? env.CASHIER_LOCAL_SETUP_TOKEN,
  };
}
