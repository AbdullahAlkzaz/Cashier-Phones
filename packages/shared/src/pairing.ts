function toAsciiDigits(value: string): string {
  let out = "";
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x0660 && code <= 0x0669)
      out += String.fromCharCode(code - 0x0660 + 0x30);
    else if (code >= 0x06f0 && code <= 0x06f9)
      out += String.fromCharCode(code - 0x06f0 + 0x30);
    else out += ch;
  }
  return out;
}

/** Accepts "192.168.1.9:4800" or a full http(s) origin; trims trailing slashes. */
export function normalizeServerAddress(input: string): string {
  const value = input.trim().replace(/\/+$/, "");
  if (!value) throw new Error("أدخل عنوان جهاز الكاشير");
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(value)
    ? value
    : `http://${value}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error("عنوان جهاز الكاشير غير صحيح");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new Error("العنوان يجب أن يبدأ بـ http:// أو https://");
  if (!url.hostname) throw new Error("عنوان جهاز الكاشير غير صحيح");
  return candidate;
}

/** Contents of a `cashier://pair?...` link. Optional parts may be missing. */
export interface PairLink {
  code: string;
  /** LAN first, then the remote tunnel; empty when the link has neither. */
  address: string;
  lanUrl?: string;
  remoteUrl?: string;
  serverId?: string;
  serverName?: string;
}

function optionalAddress(value: string | null): string | undefined {
  const text = value?.trim();
  if (!text) return undefined;
  try {
    return normalizeServerAddress(text);
  } catch {
    return undefined;
  }
}

/**
 * Parses `cashier://pair?v=1&code=..&id=..&name=..&lan=..&remote=..`.
 * Returns null for anything that is not a pairing link with a 6-digit code.
 */
export function parsePairLink(raw: string): PairLink | null {
  const value = raw.trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "cashier:" || url.host !== "pair") return null;
  if (url.searchParams.get("v") !== "1") return null;
  const code = toAsciiDigits(url.searchParams.get("code") ?? "").replace(
    /\D/g,
    "",
  );
  if (!/^\d{6}$/.test(code)) return null;

  const lanUrl = optionalAddress(url.searchParams.get("lan"));
  const remoteUrl = optionalAddress(url.searchParams.get("remote"));
  const serverId = url.searchParams.get("id")?.trim() || undefined;
  const serverName = url.searchParams.get("name")?.trim() || undefined;
  return {
    code,
    address: lanUrl ?? remoteUrl ?? "",
    ...(lanUrl ? { lanUrl } : {}),
    ...(remoteUrl ? { remoteUrl } : {}),
    ...(serverId ? { serverId } : {}),
    ...(serverName ? { serverName } : {}),
  };
}

/** Server clock minus device clock, from the HTTP `Date` header (0 when absent). */
export function clockOffsetMs(
  dateHeader: string | null | undefined,
  clientNow = Date.now(),
): number {
  if (!dateHeader) return 0;
  const serverNow = Date.parse(dateHeader);
  return Number.isNaN(serverNow) ? 0 : serverNow - clientNow;
}

/** Absolute expiry, never a decrementing counter: drift can only shorten the code. */
export function remainingSeconds(
  expiresAt: string,
  offsetMs: number,
  clientNow = Date.now(),
): number {
  const expires = Date.parse(expiresAt);
  if (Number.isNaN(expires)) return 0;
  return Math.max(0, Math.ceil((expires - (clientNow + offsetMs)) / 1000));
}

export function formatCountdown(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(
    seconds % 60,
  ).padStart(2, "0")}`;
}
