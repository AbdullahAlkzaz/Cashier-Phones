import { ApiError } from "./api";
import type { ConnectionMode } from "./connection";

/**
 * Dev-only build flag.
 * Metro/babel-preset-expo replaces `__DEV__` with a literal at build time: `true` in the
 * dev client / Metro dev server, `false` in a release build. The guard keeps the release
 * bundle safe even if the global is absent, and minification drops the dead branch.
 */
declare const __DEV__: boolean | undefined;
export const isDevBuild: boolean = typeof __DEV__ !== "undefined" && __DEV__ === true;

export type DiagnosticStage = "me" | "select" | "login";

/** Non-sensitive diagnostics: a stage, a server code and an HTTP status. Nothing else. */
export interface RemoteDiagnostic {
  stage: DiagnosticStage;
  code: string;
  status: number;
}

export const REMOTE_UNREACHABLE_MESSAGE = "تعذّر الوصول للخادم";
export const REMOTE_GENERIC_ERROR_MESSAGE = "تعذّر إكمال الطلب. حاول مرة أخرى";

export function isRemoteConnectionMode(mode: ConnectionMode): boolean {
  return mode === "tailscale" || mode === "remote";
}

/** Server codes are short uppercase tokens; anything else is dropped instead of shown. */
const SAFE_CODE = /^[A-Z0-9_]{1,40}$/;

/** Actual reach failure: no HTTP answer (timeout, offline, invalid base URL). */
export function isReachFailure(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return error.status === 0 || error.code === "NO_CONNECTION" || error.code === "TIMEOUT";
}

/** Reach failure => "تعذّر الوصول للخادم"; any server code => one generic message. */
export function remoteFailureMessage(error: unknown): string {
  return isReachFailure(error) ? REMOTE_UNREACHABLE_MESSAGE : REMOTE_GENERIC_ERROR_MESSAGE;
}

/**
 * Keeps the mapped action (clearSession/pairing/reenterKey/remoteOwnerOnly/none) and
 * replaces only the message on tailscale/remote. LAN keeps the existing message.
 */
export function unifyRemoteView<T extends { message: string }>(
  mode: ConnectionMode,
  view: T,
  error: unknown,
): T {
  return isRemoteConnectionMode(mode)
    ? { ...view, message: remoteFailureMessage(error) }
    : view;
}

/** Builds {stage, code, status} only: message, headers, tokens and URLs never copied. */
export function toRemoteDiagnostic(stage: DiagnosticStage, error: unknown): RemoteDiagnostic {
  if (!(error instanceof ApiError)) {
    // Includes "select failed" (no error object): a plain reach failure.
    return { stage, code: "NO_CONNECTION", status: 0 };
  }
  const code = SAFE_CODE.test(error.code) ? error.code : "UNKNOWN";
  const status =
    Number.isInteger(error.status) && error.status >= 0 && error.status <= 599
      ? error.status
      : 0;
  return { stage, code, status };
}

/** Diagnostic only for tailscale/remote; LAN returns null (unchanged behaviour). */
export function diagnosticForMode(
  mode: ConnectionMode,
  stage: DiagnosticStage,
  error: unknown,
): RemoteDiagnostic | null {
  return isRemoteConnectionMode(mode) ? toRemoteDiagnostic(stage, error) : null;
}

/** One short gray line under the error, dev builds only. */
export function formatDiagnosticLine(
  diagnostic: RemoteDiagnostic | null | undefined,
  dev: boolean = isDevBuild,
): string | null {
  if (!dev || !diagnostic) return null;
  const code = SAFE_CODE.test(diagnostic.code) ? diagnostic.code : "UNKNOWN";
  const status =
    Number.isInteger(diagnostic.status) && diagnostic.status >= 0 && diagnostic.status <= 599
      ? diagnostic.status
      : 0;
  return `${diagnostic.stage} · ${code} · ${status}`;
}
