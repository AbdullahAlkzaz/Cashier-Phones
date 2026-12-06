import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.dirname(new URL(import.meta.url).pathname);

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== "src_backup") walk(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}
const read = (...p: string[]) => fs.readFileSync(path.join(SRC, ...p), "utf8");

describe("no secrets in the Renderer, Preload or command line", () => {
  const rendererFiles = walk(path.join(SRC, "renderer", "src"));

  it("Renderer code never builds auth headers, reads token keys, or calls fetch directly", () => {
    expect(rendererFiles.length).toBeGreaterThan(10);
    const forbidden: Array<[string, RegExp]> = [
      ["auth header", /x-(owner|session|device)-token|x-access-key|x-cashier-local-token/i],
      ["token storage key", /cashier\.(device|session|owner)\.token/],
      ["setup token", /localSetupToken|CASHIER_LOCAL_SETUP_TOKEN/],
      ["access key", /\baccessKey\b/],
      ["sessionStorage", /sessionStorage/],
      ["direct fetch", /\bfetch\s*\(/],
    ];
    const hits: string[] = [];
    for (const file of rendererFiles) {
      const text = fs.readFileSync(file, "utf8");
      for (const [label, re] of forbidden) if (re.test(text)) hits.push(`${label}: ${path.relative(SRC, file)}`);
    }
    expect(hits).toEqual([]);
  });

  it("Renderer never exports a way to set a raw token", () => {
    const api = read("renderer", "src", "lib", "api.ts");
    expect(api).not.toMatch(/export (const|function|async function) (set|get)(Device|Session|Owner)Token/);
  });

  it("Preload exposes no secret and no generic IPC", () => {
    const preload = read("preload", "index.ts");
    expect(preload).not.toMatch(/localSetupToken|accessKey|CASHIER_ACCESS_KEY|CASHIER_LOCAL_SETUP_TOKEN/);
    expect(preload).not.toMatch(/ipcRenderer\.(invoke|send|sendSync|on)\(\s*(?!CHANNELS\.)/);
    expect(preload).not.toMatch(/exposeInMainWorld\([^)]*ipcRenderer/);
    expect(preload).not.toMatch(/require\(["']node:|from ["']node:/);
  });

  it("Main passes no token on the command line or through the Renderer environment", () => {
    const main = read("main", "index.ts");
    const args = /additionalArguments:\s*\[([\s\S]*?)\]/.exec(main)?.[1] ?? "";
    expect(args).toContain("cashier-api");
    expect(args).not.toMatch(/token|key|secret/i);
    expect(main).not.toMatch(/process\.env\.CASHIER_LOCAL_SETUP_TOKEN\s*=/);
  });

  it("secrets are written through the encrypted store only", () => {
    const local = read("main", "localToken.ts");
    expect(local).not.toMatch(/writeFileSync/);
    const store = read("main", "secretStore.ts");
    expect(store).not.toMatch(/utf8|"utf-8"/); // ciphertext is written as bytes, never plain text
  });
});
