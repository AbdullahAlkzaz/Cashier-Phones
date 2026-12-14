import type { FetchLike } from "./connection";
import { hmacSha256Hex, sha256Hex } from "./sha256";

function makeNonce(): string {
  const cryptoObj = globalThis.crypto as
    | { getRandomValues?: (array: Uint8Array) => Uint8Array }
    | undefined;
  if (cryptoObj?.getRandomValues) {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    let out = "";
    for (const b of bytes) out += b.toString(16).padStart(2, "0");
    return out;
  }
  // No Web Crypto available: keep shape/length but do not invent a dependency.
  let out = "";
  for (let i = 0; i < 32; i++) out += Math.floor(Math.random() * 16).toString(16);
  return out;
}

/**
 * True only when the server at baseUrl knows this device. The token itself is never sent.
 * This does not encrypt traffic: HTTPS is still required against eavesdropping and relays.
 */
export async function verifyServer(
  fetcher: FetchLike,
  baseUrl: string,
  deviceToken: string,
  timeoutMs = 3000,
): Promise<boolean> {
  const tokenHash = sha256Hex(deviceToken);
  const nonce = makeNonce();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(`${baseUrl}/api/v1/server-proof`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ nonce, hint: hmacSha256Hex(tokenHash, `client:${nonce}`) }),
      signal: controller.signal,
    });
    if (!response.ok) return false;
    const body = (await response.json()) as { proof?: unknown } | null;
    return body?.proof === hmacSha256Hex(tokenHash, `server:${nonce}`);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
