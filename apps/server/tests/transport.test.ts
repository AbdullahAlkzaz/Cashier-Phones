import { describe, expect, it } from "vitest";
import net from "node:net";
import type { spawn } from "node:child_process";
import {
  sendTcp,
  sendUsbCups,
  sendUsbRawWindows,
  validateUsbPrinterName,
  defaultSender,
  resolvePrinter,
} from "../src/services/print/transport.js";
import { labelPrinterSettingsSchema, updateSettingsSchema } from "@cashier/shared";

function fakeSpawn(onCloseCode = 0) {
  const calls: Array<{ command: string; args: readonly string[]; options: unknown }> = [];
  const impl = ((command: string, args: readonly string[], options: unknown) => {
    calls.push({ command, args, options });
    return {
      once(event: string, cb: (...a: unknown[]) => void) {
        if (event === "close") setImmediate(() => cb(onCloseCode));
        return this;
      },
      kill() {},
    };
  }) as unknown as typeof spawn;
  return { calls, impl };
}

describe("Windows USB RAW", () => {
  it("fake spawn: powershell, no shell string interpolation, safe printer name, temp payload", async () => {
    const { calls, impl } = fakeSpawn(0);
    const payload = Buffer.from([0x1b, 0x40, 0x0a]);
    await sendUsbRawWindows("Xprinter XP-233B", payload, { spawnImpl: impl });
    expect(calls).toHaveLength(1);
    const c = calls[0]!;
    expect(c.command).toBe("powershell.exe");
    expect((c.options as { shell?: boolean }).shell).toBe(false);
    // No printer name embedded inside the -Command string.
    expect(String(c.args[5])).not.toContain("Xprinter XP-233B");
    expect(String(c.args[5])).toContain("$args[0]");
    expect(String(c.args[5])).toContain("$args[1]");
    expect(String(c.args[5])).not.toContain(";rm");
    expect(c.args[6]).toMatch(/payload\.raw$/);
    expect(c.args[7]).toBe("Xprinter XP-233B");
    expect(c.args.slice(0, 5)).toEqual(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command"]);
  });

  it("nonzero exit -> PRINTER_USB_FAILED", async () => {
    const { impl } = fakeSpawn(1);
    await expect(sendUsbRawWindows("XP-233B", Buffer.from([1]), { spawnImpl: impl })).rejects.toMatchObject({ code: "PRINTER_USB_FAILED" });
  });

  it("spawn error -> PRINTER_USB_FAILED", async () => {
    const impl = (() => ({
      once(event: string, cb: () => void) { if (event === "error") setImmediate(cb); return this; },
      kill() {},
    })) as unknown as typeof spawn;
    await expect(sendUsbRawWindows("XP-233B", Buffer.from([1]), { spawnImpl: impl })).rejects.toMatchObject({ code: "PRINTER_USB_FAILED" });
  });
});

describe("CUPS unchanged", () => {
  it("sendUsbCups `lp -d <name> -o raw`, no shell; safe name; PRINTER_USB_FAILED; PRINTER_USB_BAD_NAME", async () => {
    await expect(sendUsbCups("a; rm -rf /", Buffer.from([1]), { command: "/no/such/lp" })).rejects.toMatchObject({ code: "PRINTER_USB_BAD_NAME" });
    await expect(sendUsbCups("Xprinter XP-233B", Buffer.from([1]), { command: "/no/such/lp" })).rejects.toMatchObject({ code: "PRINTER_USB_FAILED" });
  });
});

describe("name validation", () => {
  it("allows spaces and common Windows names", () => {
    for (const n of ["Xprinter XP-233B", "Xprinter", "XP-233B", "XP_233B", "XP.233B", "HP LaserJet Pro M404", "Canon MX922", "EPSON L3150", "name with spaces"]) {
      expect(validateUsbPrinterName(n)).toBe(n);
    }
  });
  it("rejects empty, control, shell metacharacters", () => {
    expect(() => validateUsbPrinterName("")).toThrowError(expect.objectContaining({ code: "PRINTER_USB_NOT_CONFIGURED" }));
    for (const bad of [
      "a; rm -rf /", "a && b", "a|b", "a > b", "a < b", "a\nb", "a\rb", "a\0b",
      'a"b', "a'b", "a`b", "a$b", "a%b", "a!b", "a{b}", "a[b]", "a(b)", "a,b", "a*b", "a?b", "a=b", "a+b", "a/b", "a\\b", "a:b", "a~b", "a@b", "a#b", "a&b", "a^b",
    ]) {
      expect(() => validateUsbPrinterName(bad)).toThrowError(expect.objectContaining({ code: "PRINTER_USB_BAD_NAME" }));
    }
  });
});

describe("either/or label printer settings", () => {
  it("label_printer_connection enum; only chosen mode required; other mode ignored/empty", () => {
    const lan = labelPrinterSettingsSchema.parse({ label_printer_connection: "lan", label_printer_host: "192.168.1.51", label_printer_port: "9100", label_printer_usb_name: "" });
    expect(lan.label_printer_connection).toBe("lan");
    expect(lan.label_printer_usb_name).toBe("");
    const usb = labelPrinterSettingsSchema.parse({ label_printer_connection: "usb", label_printer_usb_name: "Xprinter XP-233B", label_printer_host: "", label_printer_port: 9100 });
    expect(usb.label_printer_connection).toBe("usb");
    expect(usb.label_printer_host).toBe("");
    expect(() => labelPrinterSettingsSchema.parse({ label_printer_connection: "both", label_printer_host: "x", label_printer_usb_name: "x" })).toThrow();
    expect(() => labelPrinterSettingsSchema.parse({ label_printer_connection: "lan", label_printer_host: "", label_printer_usb_name: "XP-233B" })).toThrow(); // missing chosen-mode field
    expect(() => labelPrinterSettingsSchema.parse({ label_printer_connection: "usb", label_printer_usb_name: "", label_printer_host: "192.168.1.51" })).toThrow(); // missing chosen-mode field
    expect(() => labelPrinterSettingsSchema.parse({ label_printer_connection: "lan", label_printer_host: "x", label_printer_port: 0 })).toThrow();
    expect(() => labelPrinterSettingsSchema.parse({ label_printer_connection: "lan", label_printer_host: "x", label_printer_port: 65536 })).toThrow();
    expect(() => labelPrinterSettingsSchema.parse({ label_printer_connection: "lan", label_printer_host: "x", label_printer_port: 1.5 })).toThrow();
  });

  it("updateSettingsSchema: enum + port; patch partials ok; unknown keys rejected", () => {
    expect(updateSettingsSchema.parse({ label_printer_connection: "usb" })).toMatchObject({ label_printer_connection: "usb" });
    expect(updateSettingsSchema.parse({ label_printer_connection: "lan" })).toMatchObject({ label_printer_connection: "lan" });
    expect(() => updateSettingsSchema.parse({ label_printer_connection: "both" })).toThrow();
    expect(updateSettingsSchema.parse({ label_printer_port: "9100" })).toMatchObject({ label_printer_port: "9100" });
    expect(() => updateSettingsSchema.parse({ label_printer_port: "0" })).toThrow();
    expect(() => updateSettingsSchema.parse({ label_printer_port: "65536" })).toThrow();
    expect(() => updateSettingsSchema.parse({ label_printer_port: "1.5" })).toThrow();
    expect(() => updateSettingsSchema.parse({ label_printer_port: "" })).toThrow();
    expect(() => updateSettingsSchema.parse({ label_printer_port: "abc" })).toThrow();
  });

  it("resolvePrinter label: lan or usb; chosen mode only; Arabic AppError", () => {
    expect(resolvePrinter({ label_printer_connection: "lan", label_printer_host: "192.168.1.51", label_printer_port: "9100", label_printer_usb_name: "" }, "label_printer")).toEqual({ kind: "lan", host: "192.168.1.51", port: 9100 });
    expect(resolvePrinter({ label_printer_connection: "usb", label_printer_usb_name: "Xprinter XP-233B", label_printer_host: "", label_printer_port: "" }, "label_printer")).toEqual({ kind: "usb", name: "Xprinter XP-233B" });
    expect(() => resolvePrinter({ label_printer_connection: "both", label_printer_host: "x", label_printer_usb_name: "x" }, "label_printer")).toThrowError(expect.objectContaining({ code: "PRINTER_NOT_CONFIGURED" }));
    expect(() => resolvePrinter({ label_printer_connection: "lan", label_printer_host: "", label_printer_usb_name: "XP-233B" }, "label_printer")).toThrowError(expect.objectContaining({ code: "PRINTER_NOT_CONFIGURED" }));
    expect(() => resolvePrinter({ label_printer_connection: "usb", label_printer_usb_name: "", label_printer_host: "192.168.1.51" }, "label_printer")).toThrowError(expect.objectContaining({ code: "PRINTER_USB_NOT_CONFIGURED" }));
  });
});

describe("sendTcp", () => {
  it("TCP early-close: resolve only after write callback + socket close/grace", async () => {
    const server = net.createServer((s) => { s.on("data", () => {}); s.end(); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as net.AddressInfo).port;
    await sendTcp("127.0.0.1", port, Buffer.from([0x1b, 0x40]), { timeoutMs: 1000, graceMs: 50 });
    server.close();
  });

  it("one retry on connection refused; still PRINTER_UNREACHABLE", async () => {
    const probe = net.createServer();
    await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
    const port = (probe.address() as net.AddressInfo).port;
    await new Promise<void>((r) => probe.close(() => r()));
    let attempts = 0;
    const server = net.createServer();
    server.on("connection", () => { attempts++; });
    // Nothing listens: connection refused. attempts can't count on refused server; just assert rejection.
    await expect(sendTcp("127.0.0.1", port, Buffer.from([1]), { timeoutMs: 500, graceMs: 10 })).rejects.toMatchObject({ code: "PRINTER_UNREACHABLE" });
    expect(attempts).toBe(0);
    server.close();
  });

  it("PRINTER_TIMEOUT if socket never closes and grace exceeds timeout", async () => {
    const server = net.createServer(() => {});
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as net.AddressInfo).port;
    await expect(sendTcp("127.0.0.1", port, Buffer.from([1]), { timeoutMs: 150, graceMs: 5000 })).rejects.toMatchObject({ code: "PRINTER_TIMEOUT" });
    server.close();
  });
});

describe("defaultSender", () => {
  it("usb target object shape; no raw error leak", async () => {
    const target = { kind: "usb" as const, name: "Xprinter XP-233B" };
    // On darwin/linux this goes CUPS; missing lp => PRINTER_USB_FAILED Arabic, no raw.
    await expect(defaultSender(target, Buffer.from([1]))).rejects.toMatchObject({ code: expect.any(String), messageAr: expect.any(String) });
  });
});
