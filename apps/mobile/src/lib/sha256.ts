/** Small SHA-256 / HMAC for ASCII input, so no native module or dev-client rebuild is needed. */
const K: number[] = [];
const H0: number[] = [];
for (let n = 2; K.length < 64; n++) {
  let prime = true;
  for (let d = 2; d * d <= n; d++) if (n % d === 0) prime = false;
  if (!prime) continue;
  if (H0.length < 8) H0.push((Math.sqrt(n) % 1) * 2 ** 32 >>> 0);
  K.push((Math.cbrt(n) % 1) * 2 ** 32 >>> 0);
}

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

function digest(bytes: number[]): number[] {
  const data = bytes.slice();
  const bits = data.length * 8;
  data.push(0x80);
  while (data.length % 64 !== 56) data.push(0);
  const high = Math.floor(bits / 2 ** 32);
  for (const word of [high, bits >>> 0])
    data.push((word >>> 24) & 255, (word >>> 16) & 255, (word >>> 8) & 255, word & 255);

  const h = H0.slice();
  const w: number[] = new Array<number>(64);
  for (let off = 0; off < data.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = ((data[j]! << 24) | (data[j + 1]! << 16) | (data[j + 2]! << 8) | data[j + 3]!) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15]!;
      const b = w[i - 2]!;
      const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3);
      const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, k] = h as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const t1 =
        (k + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i]! + w[i]!) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      k = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    [a, b, c, d, e, f, g, k].forEach((v, i) => {
      h[i] = (h[i]! + v) >>> 0;
    });
  }
  return h.flatMap((v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
}

const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0) & 255);
const hex = (bytes: number[]) => bytes.map((b) => b.toString(16).padStart(2, "0")).join("");

export function sha256Hex(text: string): string {
  return hex(digest(ascii(text)));
}

export function hmacSha256Hex(key: string, message: string): string {
  let k = ascii(key);
  if (k.length > 64) k = digest(k);
  while (k.length < 64) k.push(0);
  const inner = digest([...k.map((b) => b ^ 0x36), ...ascii(message)]);
  return hex(digest([...k.map((b) => b ^ 0x5c), ...inner]));
}
