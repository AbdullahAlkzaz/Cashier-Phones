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

export type RequestSource = "lan" | "remote";

export interface ListenerSource {
  kind: "lan" | "tailscale";
  host: string;
  port: number;
}

function normalizeHost(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const normalized = normalizeIp(value);
  return normalized === "" ? undefined : normalized;
}

function sameListener(
  localAddress: string | undefined,
  localPort: number | undefined,
  listener: Pick<ListenerSource, "host" | "port">,
): boolean {
  const host = normalizeHost(listener.host);
  if (!host || !localAddress) return false;
  return host === localAddress && listener.port === localPort;
}

/**
 * Fail-closed source classification by actual listener localAddress/localPort.
 * - Loopback => lan (exception for local desktop/tests, as before).
 * - Configured LAN bind listener => lan.
 * - Anything else (including tailscale, unknown non-loopback, mismatched bind) => remote.
 */
export function classifyRequestSource(
  req: FastifyRequest,
  options: {
    lanListeners: ReadonlyArray<Pick<ListenerSource, "host" | "port">>;
    tailscaleListeners: ReadonlyArray<Pick<ListenerSource, "host" | "port">>;
  },
): RequestSource {
  const localAddress = normalizeHost(req.socket.localAddress);
  const localPort = req.socket.localPort;
  const remoteIp = normalizeHost(req.socket.remoteAddress) ?? normalizeHost(req.ip);
  // Loopback exception (local desktop/tests) always stays lan.
  if (localAddress && isLoopback(localAddress)) return "lan";
  if (!localAddress) {
    // Inject/synthetic requests may not expose localAddress; preserve loopback behavior.
    return remoteIp && isLoopback(remoteIp) ? "lan" : "remote";
  }
  for (const listener of options.lanListeners) {
    if (sameListener(localAddress, localPort, listener)) return "lan";
  }
  // Tailscale listeners and any unknown non-loopback listener are treated as remote.
  void options.tailscaleListeners;
  return "remote";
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
 * Paths that remain reachable on remote listeners when
 * CASHIER_REMOTE_OWNER_ONLY=1. Everything else is either explicitly blocked or
 * requires an authenticated owner session.
 *
 * Decision (phase 2/2.5): /health = allowed (liveness probe, no sensitive data).
 * /setup/status = allowed (non-sensitive setup-state probe needed by clients).
 * /server-info = DENIED on remote (public identity not needed over remote; avoid
 * unnecessary disclosure; mobile uses /server-proof + paired connection flow).
 * /server-proof = allowed on remote (challenge/response HMAC only; no token/hash leaked;
 * mobile needs it before trusting a tailscale URL).
 * /setup = denied on remote (sensitive/bootstrap; LAN-only). /connection-info = denied.
 */
export const REMOTE_ALLOWED_PUBLIC_PATHS = new Set([
  "/api/v1/health",
  "/api/v1/setup/status",
  "/api/v1/server-proof",
]);

/** Paths that may proceed on remote (after allowlist) for owner auth flows. */
export const REMOTE_ALLOWED_AUTH_PATHS = new Set([
  "/api/v1/auth/login",
  "/api/v1/auth/owner-login",
  "/api/v1/auth/logout",
  "/api/v1/auth/lock",
  "/api/v1/auth/unlock",
  "/api/v1/auth/me",
]);

export function isRemoteAllowedPath(path: string): boolean {
  return REMOTE_ALLOWED_PUBLIC_PATHS.has(path) || REMOTE_ALLOWED_AUTH_PATHS.has(path);
}

/** Explicitly blocked on remote (even before auth), in addition to LOCAL_ONLY_PATHS. */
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

/**
 * Safe path normalization for security guards. Returns null when the path is
 * malformed or contains encoded separators / invalid percent-encoding.
 */
export function normalizeRequestPath(rawUrl: string): string | null {
  const pathOnly = rawUrl.split("?")[0] ?? "/";
  if (pathOnly.includes("\\")) return null;
  if (pathOnly.includes("\0")) return null;
  const segments = pathOnly.split("/");
  const out: string[] = [];
  for (const segment of segments) {
    if (segment === "") {
      out.push(segment);
      continue;
    }
    // Reject encoded separators / percent signs that would hide separators.
    if (/%2f|%5c|%25/i.test(segment)) return null;
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return null;
    }
    if (decoded.includes("/") || decoded.includes("\\") || decoded.includes("\0")) return null;
    out.push(decoded);
  }
  // Collapse duplicate slashes while preserving leading slash.
  const normalized = out.join("/").replace(/\/{2,}/g, "/");
  if (!normalized.startsWith("/")) return `/${normalized}`;
  return normalized;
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
