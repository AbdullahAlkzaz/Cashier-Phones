import { parsePairLink, type PairLink } from "@cashier/shared";
import { ApiError, type PairResult } from "./api";
import type { FetchLike } from "./connection";

export interface ServerInfo {
  server_id: string;
  name: string;
}

async function fetchJson(
  fetcher: FetchLike,
  url: string,
  timeoutMs: number,
): Promise<{ ok: boolean; status: number; body: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(url, { signal: controller.signal });
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    return { ok: response.ok, status: response.status, body };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchServerInfo(
  fetcher: FetchLike,
  baseUrl: string,
  timeoutMs = 1000,
): Promise<ServerInfo | null> {
  try {
    const res = await fetchJson(
      fetcher,
      `${baseUrl.replace(/\/+$/, "")}/api/v1/server-info`,
      timeoutMs,
    );
    if (!res.ok) return null;
    const body = res.body as Record<string, unknown> | undefined;
    if (
      body &&
      typeof body.server_id === "string" &&
      typeof body.name === "string"
    ) {
      return { server_id: body.server_id, name: body.name };
    }
    return null;
  } catch {
    return null;
  }
}

/** Probe LAN first (1s), then remote. Returns the reachable server info and base URL. */
export async function resolveServerFromLink(
  fetcher: FetchLike,
  link: Pick<PairLink, "lanUrl" | "remoteUrl">,
  timeoutMs = 1000,
): Promise<{ info: ServerInfo; baseUrl: string } | null> {
  for (const baseUrl of [link.lanUrl, link.remoteUrl]) {
    if (!baseUrl) continue;
    const info = await fetchServerInfo(fetcher, baseUrl, timeoutMs);
    if (info) return { info, baseUrl };
  }
  return null;
}

export interface PairFromLinkDeps {
  fetcher: FetchLike;
  pair: (baseUrl: string, code: string) => Promise<PairResult>;
}

/**
 * Scan flow: verify server identity before sending the pairing code.
 * Never sends the code when the QR points to a different server.
 */
export async function pairFromScannedLink(
  deps: PairFromLinkDeps,
  link: PairLink,
): Promise<PairResult> {
  const resolved = await resolveServerFromLink(deps.fetcher, link);
  if (!resolved)
    throw new ApiError(
      0,
      "NO_CONNECTION",
      link.remoteUrl
        ? "تعذر الاتصال بالخادم. تحقق من اتصال الواي فاي أو الرابط البعيد."
        : "تعذر الاتصال بالخادم. تحقق من اتصال الواي فاي.",
    );

  if (!link.serverId || resolved.info.server_id !== link.serverId) {
    throw new ApiError(
      409,
      "SERVER_MISMATCH",
      "رمز الربط هذا لجهاز كاشير مختلف. امسح الرمز الصحيح.",
    );
  }

  return deps.pair(resolved.baseUrl, link.code);
}

export type ScanResult =
  | { action: "ignore" }
  | { action: "invalid" }
  | { action: "pair"; link: PairLink };

export function interpretQrScan(raw: string, locked: boolean): ScanResult {
  if (locked) return { action: "ignore" };
  const link = parsePairLink(raw);
  if (!link) return { action: "invalid" };
  return { action: "pair", link };
}

export function resolvePairingMode(
  mode: "scan" | "manual",
  permission: { granted: boolean; canAskAgain: boolean } | null | undefined,
): "scan" | "manual" {
  if (mode === "scan" && permission && !permission.granted && !permission.canAskAgain) {
    return "manual";
  }
  return mode;
}
