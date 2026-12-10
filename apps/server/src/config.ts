import path from "node:path";
import os from "node:os";
import net from "node:net";
import { assertNotAppDataPath } from "./db/pathGuard.js";

export type BindTargetKind = "lan" | "tailscale" | "loopback";

export interface BindTarget {
  kind: BindTargetKind;
  host: string;
  port: number;
}

export interface Config {
  port: number;
  host: string;
  dataDir: string;
  localSetupToken?: string;
  /**
   * Optional secondary listener for owner-only remote access over Tailscale.
   * Disabled by default; absence must not prevent LAN startup.
   */
  tailscale?: BindTarget;
  /** Optional 127.0.0.1 listener for the embedded desktop (CASHIER_LOOPBACK_ENABLED=1). */
  loopback?: BindTarget;
}

export function isWildcardHost(host: string): boolean {
  return host === "0.0.0.0" || host === "::" || host === "";
}

export function isRemoteOwnerOnlyEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CASHIER_REMOTE_OWNER_ONLY === "1";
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

/** Tailscale node IPv4s live in CGNAT range 100.64.0.0/10. */
export function isTailscaleIpv4(address: string): boolean {
  const octets = address.split(".").map(Number);
  const [first, second] = octets;
  return (
    octets.length === 4 &&
    first === 100 &&
    second !== undefined &&
    second >= 64 &&
    second <= 127
  );
}

/** Adapters that carry private addresses but are not the shop network (VMs, WSL, VPNs). */
const VIRTUAL_INTERFACE = /vethernet|virtualbox|vmware|vmnet|vbox|hyper-v|wsl|docker|veth|^br-|bluetooth|loopback|tailscale|zerotier|^utun|^tun|^tap/i;

export function isVirtualInterfaceName(name: string): boolean {
  return VIRTUAL_INTERFACE.test(name);
}

function collectLanHosts(
  interfaces: ReturnType<typeof os.networkInterfaces>,
  skipVirtual: boolean,
): string[] {
  const hosts: string[] = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    if (skipVirtual && isVirtualInterfaceName(name)) continue;
    for (const entry of entries ?? []) {
      if (
        entry.family !== "IPv4" ||
        entry.internal ||
        !isPrivateLanIpv4(entry.address)
      )
        continue;
      hosts.push(entry.address);
    }
  }
  return hosts;
}

/** Private IPv4 addresses of this PC, real adapters first (virtual ones only as a last resort). */
export function findLanHosts(
  interfaces = os.networkInterfaces(),
): string[] {
  const real = collectLanHosts(interfaces, true);
  return real.length > 0 ? real : collectLanHosts(interfaces, false);
}

export function findLanHost(
  interfaces = os.networkInterfaces(),
): string | undefined {
  return findLanHosts(interfaces)[0];
}

export function findTailscaleHost(
  interfaces = os.networkInterfaces(),
): string | undefined {
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family !== "IPv4" || entry.internal || !isTailscaleIpv4(entry.address))
        continue;
      return entry.address;
    }
  }
  return undefined;
}

function parsePort(value: string | number | undefined, fallback: number): number {
  const port = typeof value === "number" ? value : Number(value ?? fallback);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error("CASHIER_PORT must be a valid TCP port");
  return port;
}

function tailscaleEnabled(env: NodeJS.ProcessEnv): boolean {
  return env.CASHIER_TAILSCALE_ENABLED === "1";
}

function loadTailscaleTarget(
  env: NodeJS.ProcessEnv,
  port: number,
  overrides: Partial<Config>,
): BindTarget | undefined {
  if (!tailscaleEnabled(env)) return undefined;
  const explicit = env.CASHIER_TAILSCALE_HOST?.trim();
  const host = explicit ? explicit : findTailscaleHost();
  if (!host) {
    console.warn(
      "[cashier] Tailscale listener enabled but no 100.64.0.0/10 interface was found; continuing with LAN only",
    );
    return undefined;
  }
  if (isWildcardHost(host) || net.isIP(host) === 0 || !isTailscaleIpv4(host)) {
    throw new Error(
      "CASHIER_TAILSCALE_HOST must be a specific Tailscale IPv4 address (100.64.0.0/10)",
    );
  }
  const tailscalePort = parsePort(env.CASHIER_TAILSCALE_PORT, port);
  const fromOverride = overrides.tailscale;
  return fromOverride ?? { kind: "tailscale", host, port: tailscalePort };
}

function loadLoopbackTarget(
  env: NodeJS.ProcessEnv,
  port: number,
): BindTarget | undefined {
  if (env.CASHIER_LOOPBACK_ENABLED !== "1") return undefined;
  return {
    kind: "loopback",
    host: "127.0.0.1",
    port: parsePort(env.CASHIER_LOOPBACK_PORT, port),
  };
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
  const port = parsePort(overrides.port ?? env.CASHIER_PORT, 4800);
  const tailscale = loadTailscaleTarget(env, port, overrides);
  const loopback = loadLoopbackTarget(env, port);
  return {
    port,
    host,
    dataDir,
    localSetupToken: overrides.localSetupToken ?? env.CASHIER_LOCAL_SETUP_TOKEN,
    ...(tailscale ? { tailscale } : {}),
    ...(loopback ? { loopback } : {}),
  };
}

export function bindTargets(config: Config): BindTarget[] {
  const targets: BindTarget[] = [{ kind: "lan", host: config.host, port: config.port }];
  if (config.tailscale) targets.push(config.tailscale);
  if (config.loopback) targets.push(config.loopback);
  return targets;
}
