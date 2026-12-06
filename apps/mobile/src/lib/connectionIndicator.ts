import type { ConnectionMode } from "./connection";

export type ConnectionTone = "ok" | "remote" | "offline";

export interface ConnectionIndicator {
  label: string;
  tone: ConnectionTone;
  /** True when no financial or stock action may run and data is read-only. */
  offline: boolean;
}

export function describeConnection(mode: ConnectionMode): ConnectionIndicator {
  if (mode === "lan") return { label: "متصل بشبكة المحل", tone: "ok", offline: false };
  if (mode === "tailscale") return { label: "متصل عن بعد (Tailscale)", tone: "remote", offline: false };
  if (mode === "remote") return { label: "متصل عن بعد", tone: "remote", offline: false };
  return { label: "غير متصل", tone: "offline", offline: true };
}
