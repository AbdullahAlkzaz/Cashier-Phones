import { healthOk, type FetchLike } from "./connection";
import { verifyServer } from "./identity";

/** Server default (apps/server/src/config.ts). The saved LAN URL's port wins when present. */
export const DEFAULT_SERVER_PORT = 4800;
export const SCAN_HEALTH_TIMEOUT_MS = 700;
export const SCAN_VERIFY_TIMEOUT_MS = 3000;
export const SCAN_CONCURRENCY = 24;
/** Same subnet is not re-scanned automatically within this window after a miss. */
export const SCAN_COOLDOWN_MS = 15_000;

export interface DiscoveryRequest {
  /** The LAN URL that just failed (used for port and ordering hints). */
  lastUrl: string;
  deviceToken: string;
  /** User-initiated retry: ignore the cooldown. */
  force?: boolean;
}

/** Resolves to a verified `http://ip:port`, or undefined when nothing was found. */
export type LanDiscoverer = (request: DiscoveryRequest) => Promise<string | undefined>;

export function parseIpv4(value: string): [number, number, number, number] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value.trim());
  if (!match) return null;
  const octets = match.slice(1).map(Number);
  if (octets.some((n) => n > 255)) return null;
  return octets as [number, number, number, number];
}

/** RFC1918 only: a scan is never aimed at public or link-local ranges. */
export function isPrivateLanIpv4(value: string): boolean {
  const o = parseIpv4(value);
  if (!o) return false;
  return o[0] === 10 || (o[0] === 172 && o[1] >= 16 && o[1] <= 31) || (o[0] === 192 && o[1] === 168);
}

export function parseHttpHostPort(url: string): { host: string; port: number } | null {
  const match = /^http:\/\/([^\s/:?#]+)(?::(\d{1,5}))?(?:[/?#].*)?$/.exec(url.trim());
  if (!match) return null;
  const port = match[2] ? Number(match[2]) : 80;
  if (port < 1 || port > 65535) return null;
  return { host: match[1]!, port };
}

/**
 * Every host of the phone's /24 except the phone itself, closest to the last known
 * address first (DHCP usually hands the same device a nearby address).
 */
export function scanCandidates(phoneIp: string, port: number, lastUrl = ""): string[] {
  const phone = parseIpv4(phoneIp);
  if (!phone || !isPrivateLanIpv4(phoneIp)) return [];
  const prefix = `${phone[0]}.${phone[1]}.${phone[2]}`;
  const last = parseHttpHostPort(lastUrl);
  const lastOctets = last ? parseIpv4(last.host) : null;
  const sameSubnet = lastOctets && `${lastOctets[0]}.${lastOctets[1]}.${lastOctets[2]}` === prefix;
  const anchor = sameSubnet ? lastOctets[3] : phone[3];
  const octets: number[] = [];
  for (let n = 1; n <= 254; n++) {
    if (n === phone[3]) continue;
    if (sameSubnet && n === lastOctets[3]) continue; // just tried by the normal check
    octets.push(n);
  }
  octets.sort((a, b) => Math.abs(a - anchor) - Math.abs(b - anchor) || a - b);
  return octets.map((n) => `http://${prefix}.${n}:${port}`);
}

async function firstMatch(
  urls: string[],
  probe: (url: string) => Promise<boolean>,
  concurrency: number,
): Promise<string | undefined> {
  let next = 0;
  let found: string | undefined;
  const worker = async () => {
    while (found === undefined) {
      const index = next++;
      if (index >= urls.length) return;
      const url = urls[index]!;
      if (await probe(url)) found ??= url;
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, worker));
  return found;
}

export interface LanDiscoveryDeps {
  fetcher: FetchLike;
  /** Phone's current private IPv4 on Wi-Fi/Ethernet, or undefined (mobile data, offline). */
  getPhoneIp: () => Promise<string | undefined>;
  now?: () => number;
}

/**
 * Finds the Cashier server on the phone's current network. A host is accepted only after
 * `verifyServer` proves it knows this device's token, so a paired phone can never be
 * redirected to another machine that merely answers /health.
 */
export function createLanDiscoverer(deps: LanDiscoveryDeps): LanDiscoverer {
  const now = deps.now ?? Date.now;
  let inflight: Promise<string | undefined> | undefined;
  let lastMiss: { prefix: string; at: number } | undefined;

  const run = async (request: DiscoveryRequest): Promise<string | undefined> => {
    if (!request.deviceToken) return undefined; // unpaired: nothing to verify against
    const phoneIp = await deps.getPhoneIp();
    if (!phoneIp || !isPrivateLanIpv4(phoneIp)) return undefined;
    const prefix = phoneIp.split(".").slice(0, 3).join(".");
    if (
      !request.force &&
      lastMiss &&
      lastMiss.prefix === prefix &&
      now() - lastMiss.at < SCAN_COOLDOWN_MS
    )
      return undefined;
    const port = parseHttpHostPort(request.lastUrl)?.port ?? DEFAULT_SERVER_PORT;
    const urls = scanCandidates(phoneIp, port, request.lastUrl);
    const found = await firstMatch(
      urls,
      async (url) =>
        (await healthOk(deps.fetcher, url, SCAN_HEALTH_TIMEOUT_MS)) &&
        (await verifyServer(deps.fetcher, url, request.deviceToken, SCAN_VERIFY_TIMEOUT_MS)),
      SCAN_CONCURRENCY,
    );
    lastMiss = found ? undefined : { prefix, at: now() };
    return found;
  };

  return (request) => {
    inflight ??= run(request).finally(() => {
      inflight = undefined;
    });
    return inflight;
  };
}
