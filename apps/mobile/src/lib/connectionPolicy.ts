import type { ConnectionMode } from "./connection";

export type CandidateKind = "lan" | "tailscale" | "remote";

export interface CandidateTimeouts {
  healthMs: number;
  verifyMs: number;
}

/** LAN keeps today's behavior: health 1000ms, verifyServer 3000ms. */
export const LAN_HEALTH_TIMEOUT_MS = 1000;
export const LAN_VERIFY_TIMEOUT_MS = 3000;
/** Tailscale/remote relay can be ~190ms RTT, so give them more room. */
export const REMOTE_HEALTH_TIMEOUT_MS = 4000;
export const REMOTE_VERIFY_TIMEOUT_MS = 6000;

export const DEVICE_TOKEN_REREAD_DELAY_MS = 150;

export const CANDIDATE_TIMEOUTS: Record<CandidateKind, CandidateTimeouts> = {
  lan: { healthMs: LAN_HEALTH_TIMEOUT_MS, verifyMs: LAN_VERIFY_TIMEOUT_MS },
  tailscale: { healthMs: REMOTE_HEALTH_TIMEOUT_MS, verifyMs: REMOTE_VERIFY_TIMEOUT_MS },
  remote: { healthMs: REMOTE_HEALTH_TIMEOUT_MS, verifyMs: REMOTE_VERIFY_TIMEOUT_MS },
};

export function timeoutsFor(kind: CandidateKind): CandidateTimeouts {
  return CANDIDATE_TIMEOUTS[kind];
}

export function isConfirmedDeviceInvalidation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return code === "DEVICE_TOKEN_INVALID" || code === "DEVICE_REVOKED";
}

/** Confirmed by server code only (not HTTP status): BAD_ACCESS_KEY is also 401 but must stay suppressed on remote/tailscale. */
export function isConfirmedSessionInvalidation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return code === "SESSION_INVALID" || code === "SESSION_LOCKED";
}

export const NO_CONNECTION_RETRY_MESSAGE = "لا يوجد اتصال بالخادم. حاول مرة أخرى.";

/** On tailscale/remote only, block pairing/session clear unless the server confirmed device invalidation. */
export function shouldSuppressPairingAction(mode: ConnectionMode): boolean {
  return mode === "tailscale" || mode === "remote";
}

/** Tailscale/remote transient/unconfirmed failures: suppress pairing/session clear. SESSION_INVALID/SESSION_LOCKED are confirmed and must NOT be suppressed. */
export function shouldSuppressTransientRemoteError(mode: ConnectionMode, error: unknown): boolean {
  return shouldSuppressPairingAction(mode)
    && !isConfirmedDeviceInvalidation(error)
    && !isConfirmedSessionInvalidation(error);
}

export type RefreshAuthFailure = { kind: "transient"; message: string } | { kind: "handle" };

export function classifyRefreshAuthFailure(mode: ConnectionMode, error: unknown): RefreshAuthFailure {
  if (shouldSuppressTransientRemoteError(mode, error)) {
    return { kind: "transient", message: NO_CONNECTION_RETRY_MESSAGE };
  }
  return { kind: "handle" };
}

export async function readDeviceTokenOnce(
  read: () => Promise<string | null | undefined>,
  delayMs = DEVICE_TOKEN_REREAD_DELAY_MS,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<string> {
  const first = (await read()) ?? "";
  if (first) return first;
  await sleep(delayMs);
  return (await read()) ?? "";
}
