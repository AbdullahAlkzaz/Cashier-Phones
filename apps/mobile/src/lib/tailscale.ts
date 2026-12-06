/** Tailscale CGNAT range used by Cashier: 100.64.0.0/10 only. */
export function isTailscaleCgnatIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const parts = m.slice(1).map((n) => Number(n));
  if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts as [number, number, number, number];
  return a === 100 && b >= 64 && b <= 127;
}

function normalizeHttpUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  const match = /^(https?):\/\/([^\s/?#]+)(?::(\d+))?(?:\/[^\s]*)?$/i.exec(trimmed);
  if (!match) throw new Error("أدخل رابطًا صحيحًا يبدأ ب http أو https");
  const protocol = match[1]!.toLowerCase();
  const host = match[2]!.toLowerCase();
  const port = match[3] ? `:${match[3]}` : "";
  return `${protocol}://${host}${port}`;
}

/** Accepts only http:// URLs whose host is in 100.64.0.0/10. */
export function normalizeTailscaleBaseUrl(input: string): string {
  const value = normalizeHttpUrl(input);
  const match = /^http:\/\/([^\s/:?#]+)(?::\d+)?$/i.exec(value);
  if (!match) throw new Error("رابط Tailscale يجب أن يبدأ ب http:// ضمن نطاق 100.64.0.0/10");
  const host = match[1]!;
  if (!isTailscaleCgnatIpv4(host)) {
    throw new Error("رابط Tailscale يجب أن يكون بعنوان 100.64.x.x إلى 100.127.x.x");
  }
  return value;
}
