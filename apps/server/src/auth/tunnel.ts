import os from "node:os";
import type { FastifyRequest } from "fastify";
import { OWNER_ONLY_SET } from "@cashier/shared";
import type { RoutePermission } from "./routePermissions.js";

const TUNNEL_HEADERS = [
  "cf-connecting-ip",
  "cf-ray",
  "x-forwarded-for",
  "forwarded",
] as const;

/** True when the request came through a tunnel/proxy that can forge the peer address. */
export function isViaTunnel(req: FastifyRequest): boolean {
  return TUNNEL_HEADERS.some((name) => req.headers[name] !== undefined);
}

export type RequestSource = "lan" | "tailscale";

export interface ListenerSource {
  kind: RequestSource;
  host: string;
  port: number;
}

function normalizeHost(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const normalized = normalizeIp(value);
  return normalized === "" ? undefined : normalized;
}

/**
 * Classifies the request by the actual listener that accepted it (socket local
 * address/port), not by client-controlled headers. Unknown listeners default to
 * "lan" so the default/flag-off path keeps existing behavior.
 */
export function classifyRequestSource(
  req: FastifyRequest,
  tailscaleListeners: ReadonlyArray<Pick<ListenerSource, "host" | "port">>,
): RequestSource {
  if (tailscaleListeners.length === 0) return "lan";
  const localAddress = normalizeHost(req.socket.localAddress);
  const localPort = req.socket.localPort;
  for (const listener of tailscaleListeners) {
    const host = normalizeHost(listener.host);
    if (!host || !localAddress) continue;
    if (host !== localAddress) continue;
    if (listener.port === localPort) return "tailscale";
  }
  return "lan";
}

export const LOCAL_ONLY_PATHS = new Set([
  "/api/v1/devices/pair",
  "/api/v1/owner/reset",
  "/api/v1/auth/owner-pin",
]);

/** Sensitive routes that must never be reachable through the tunnel. */
export function isLocalOnlyRequest(
  path: string,
  permission: RoutePermission | undefined,
): boolean {
  return (
    LOCAL_ONLY_PATHS.has(path) ||
    (permission !== undefined &&
      permission !== "PUBLIC" &&
      OWNER_ONLY_SET.has(permission))
  );
}

/**
 * Paths that remain reachable on the Tailscale remote listener when
 * CASHIER_REMOTE_OWNER_ONLY=1. Everything else is either explicitly blocked or
 * requires an authenticated owner session.
 *
 * Decision (phase 2): /health and /setup/status are harmless liveness/state
 * probes; /server-info is public identity. /setup and /server-proof are denied
 * on tailscale (sensitive/bootstrap paths; pairing is LAN-only).
 */
export const TAILSCALE_ALLOWED_PUBLIC_PATHS = new Set([
  "/api/v1/health",
  "/api/v1/setup/status",
  "/api/v1/server-info",
]);

/** Explicitly blocked on tailscale (even before auth), in addition to LOCAL_ONLY_PATHS. */
export const TAILSCALE_BLOCKED_PATH_PREFIXES = ["/api/v1/devices"];

export function isTailscaleBlockedPath(
  path: string,
  permission?: RoutePermission,
): boolean {
  if (isLocalOnlyRequest(path, permission)) return true;
  if (path === "/api/v1/pairing-codes") return true;
  return TAILSCALE_BLOCKED_PATH_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

const normalizeIp = (ip: string): string =>
  ip.startsWith("::ffff:") ? ip.slice(7) : ip;

const isLoopback = (ip: string): boolean => {
  const value = normalizeIp(ip);
  return value === "127.0.0.1" || value === "::1";
};

const hostAddresses = (): Set<string> => {
  const addresses = new Set<string>();
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.internal) continue;
      addresses.add(normalizeIp(entry.address));
    }
  }
  return addresses;
};

/** Loopback or one of this machine's own interface addresses. */
function isLocalSocket(req: FastifyRequest): boolean {
  const remote = req.socket.remoteAddress;
  if (!remote) return false;
  const value = normalizeIp(remote);
  if (isLoopback(value)) return true;
  const local = req.socket.localAddress;
  if (local && normalizeIp(local) === value) return true;
  return hostAddresses().has(value);
}

/**
 * Owner-lockout key. Cloudflare's cf-connecting-ip is trusted only when the
 * tunnel connector connects from this machine's own address; otherwise req.ip
 * (the real socket peer, with trustProxy off) is used.
 */
export function clientKey(req: FastifyRequest): string {
  const raw = req.headers["cf-connecting-ip"];
  const forwarded = Array.isArray(raw) ? raw[0] : raw;
  if (
    typeof forwarded === "string" &&
    forwarded.trim() !== "" &&
    isLocalSocket(req)
  )
    return forwarded.trim();
  return req.ip;
}
