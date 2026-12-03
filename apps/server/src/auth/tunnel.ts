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
