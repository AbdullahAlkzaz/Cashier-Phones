import { randomUUID } from "node:crypto";
import type { Db } from "../db/index.js";
import { getSetting, setSetting } from "./settingsService.js";

export interface ServerInfo {
  server_id: string;
  name: string;
  lan_url: string;
  remote_url: string;
}

const trimTrailingSlashes = (value: string) => value.trim().replace(/\/+$/, "");

/** Stable server identity: generated once on first read and never regenerated. */
export function getServerId(db: Db): string {
  const existing = getSetting(db, "server_id")?.trim();
  if (existing) return existing;
  const created = randomUUID();
  db.transaction(() => {
    if (!getSetting(db, "server_id")?.trim()) setSetting(db, "server_id", created);
  })();
  return getSetting(db, "server_id")!.trim();
}

/** The shop name is what devices show; the app name is only a fallback. */
export function getServerName(db: Db): string {
  return (
    getSetting(db, "shop_name")?.trim() ||
    getSetting(db, "app_name")?.trim() ||
    "Cashier"
  );
}

export function getRemoteUrl(db: Db): string {
  return trimTrailingSlashes(getSetting(db, "remote_url") ?? "");
}

/** Empty means unset, so it is removed rather than stored as a blank value. */
export function setRemoteUrl(db: Db, value: string): void {
  const normalized = trimTrailingSlashes(value);
  if (!normalized) {
    db.prepare("DELETE FROM settings WHERE key = 'remote_url'").run();
    return;
  }
  setSetting(db, "remote_url", normalized);
}

export function getServerInfo(db: Db, lanUrl?: string): ServerInfo {
  return {
    server_id: getServerId(db),
    name: getServerName(db),
    lan_url: trimTrailingSlashes(lanUrl ?? ""),
    remote_url: getRemoteUrl(db),
  };
}

/** cashier://pair?v=1&code=..&id=..&name=..&lan=..&remote=.. — empty values are omitted. */
export function buildPairUrl(info: ServerInfo, code: string): string {
  const params: Array<[string, string]> = [
    ["v", "1"],
    ["code", code],
    ["id", info.server_id],
    ["name", info.name],
    ["lan", info.lan_url],
    ["remote", info.remote_url],
  ];
  return `cashier://pair?${params
    .filter(([, value]) => value !== "")
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&")}`;
}
