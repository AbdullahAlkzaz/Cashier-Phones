import net from "node:net";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AppError } from "../../errors.js";

export type PrinterTarget =
  | { kind: "lan"; host: string; port: number }
  | { kind: "usb"; name: string };

export type Sender = (target: PrinterTarget, payload: Buffer) => Promise<void>;

export const PrintErrors = {
  notConfigured: () =>
    new AppError(400, "PRINTER_NOT_CONFIGURED", "عنوان الطابعة غير مضبوط. اضبطه من الإعدادات"),
  usbNotConfigured: () =>
    new AppError(400, "PRINTER_USB_NOT_CONFIGURED", "اسم طابعة USB غير مضبوط. اكتب اسمها من الإعدادات"),
  usbBadName: () =>
    new AppError(400, "PRINTER_USB_BAD_NAME", "اسم الطابعة غير صحيح. استخدم الاسم الظاهر في النظام بدون رموز خطيرة"),
  usbFailed: () =>
    new AppError(502, "PRINTER_USB_FAILED", "تعذر الطباعة على طابعة USB. تأكد أنها متصلة ومضافة للجهاز"),
  unreachable: () =>
    new AppError(502, "PRINTER_UNREACHABLE", "تعذر الاتصال بالطابعة. تأكد أنها تعمل ومتصلة بالشبكة"),
  timeout: () =>
    new AppError(504, "PRINTER_TIMEOUT", "الطابعة لا ترد. تأكد أنها تعمل ومتصلة بالشبكة"),
  saleVoided: () =>
    new AppError(409, "SALE_VOIDED", "لا يمكن طباعة فاتورة ملغاة"),
};

/** Printer queue/name: spaces + common Windows chars allowed; reject control + shell metacharacters. */
const MAX_NAME_LEN = 127;
const SHELL_METACHARS = /[\x00-\x1F\x7F;&|<>^"'`$%!{}[\](),*?=+\/\\:~@#]/;

export function validateUsbPrinterName(raw: string): string {
  const name = raw.trim();
  if (!name) throw PrintErrors.usbNotConfigured();
  if (name.length > MAX_NAME_LEN) throw PrintErrors.usbBadName();
  if (SHELL_METACHARS.test(name)) throw PrintErrors.usbBadName();
  return name;
}

/** Reads printer settings (receipt_printer_* / label_printer_*). */
export function resolvePrinter(
  settings: Record<string, string | undefined>,
  prefix: "receipt_printer" | "label_printer",
): PrinterTarget {
  const connection = (settings[`${prefix}_connection`] ?? "lan").trim().toLowerCase();
  if (connection !== "usb" && connection !== "lan") throw PrintErrors.notConfigured();
  if (connection === "usb") {
    const name = validateUsbPrinterName((settings[`${prefix}_usb_name`] ?? "").trim());
    return { kind: "usb", name };
  }
  const host = (settings[`${prefix}_host`] ?? "").trim();
  if (!host) throw PrintErrors.notConfigured();
  const port = Number(settings[`${prefix}_port`] ?? "9100");
  return { kind: "lan", host, port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 9100 };
}

export interface TcpOptions {
  timeoutMs?: number;
  /** How long to wait for the printer to close after we finished sending. */
  graceMs?: number;
}

class TcpFailure extends Error {
  constructor(
    public appError: AppError,
    public connectionRefused = false,
  ) {
    super(appError.code);
  }
}

function sendTcpOnce(host: string, port: number, payload: Buffer, opts: TcpOptions): Promise<void> {
  const { timeoutMs = 8000, graceMs = 1500 } = opts;
  return new Promise<void>((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    let writeSucceeded = false;
    let closed = false;
    let timer: NodeJS.Timeout | undefined;
    let grace: NodeJS.Timeout | undefined;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (grace) clearTimeout(grace);
      socket.destroy();
    };
    const settle = (err?: AppError, connectionRefused = false) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(new TcpFailure(err, connectionRefused));
      else resolve();
    };
    const maybeResolve = () => {
      if (settled) return;
      // Resolve only after write callback succeeded AND socket closed OR grace passed.
      if (writeSucceeded && closed) settle();
    };

    timer = setTimeout(() => settle(PrintErrors.timeout()), timeoutMs);
    socket.once("error", (err: NodeJS.ErrnoException) => {
      const refused = err.code === "ECONNREFUSED";
      settle(PrintErrors.unreachable(), refused);
    });
    socket.once("close", () => {
      closed = true;
      maybeResolve();
    });
    socket.once("connect", () => {
      socket.write(payload, (err) => {
        if (err) {
          settle(PrintErrors.unreachable(), false);
          return;
        }
        writeSucceeded = true;
        socket.end(() => {
          // Data is flushed. Let the printer close first; do not hang if it never does.
          grace = setTimeout(() => {
            if (writeSucceeded) settle();
          }, graceMs);
          // If close already fired, resolve via maybeResolve; grace still guards hangs.
          maybeResolve();
        });
      });
    });
  });
}

/** One retry on connection refused. Never leak raw errors. */
export function sendTcp(host: string, port: number, payload: Buffer, opts: TcpOptions = {}): Promise<void> {
  return sendTcpOnce(host, port, payload, opts).catch((e: unknown) => {
    if (e instanceof TcpFailure && e.connectionRefused) {
      return sendTcpOnce(host, port, payload, opts).catch((e2: unknown) => {
        if (e2 instanceof TcpFailure) throw e2.appError;
        throw PrintErrors.unreachable();
      });
    }
    if (e instanceof TcpFailure) throw e.appError;
    throw PrintErrors.unreachable();
  });
}

/** macOS/Linux: send raw bytes to a CUPS queue (`lp -o raw`). The queue name is the *_usb_name setting. */
export async function sendUsbCups(
  queue: string,
  payload: Buffer,
  opts: { command?: string; timeoutMs?: number } = {},
): Promise<void> {
  const { command = "lp", timeoutMs = 15000 } = opts;
  const name = validateUsbPrinterName(queue);
  // execFile-style args (no shell), no string interpolation.
  return await new Promise<void>((resolve, reject) => {
    const child = spawn(command, ["-d", name, "-o", "raw"], { stdio: ["pipe", "ignore", "ignore"], shell: false });
    let done = false;
    const finish = (err?: AppError) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (err) {
        child.kill();
        reject(err);
      } else resolve();
    };
    const timer = setTimeout(() => finish(PrintErrors.timeout()), timeoutMs);
    child.once("error", () => finish(PrintErrors.usbFailed()));
    child.once("close", (code) => finish(code === 0 ? undefined : PrintErrors.usbFailed()));
    child.stdin.on("error", () => finish(PrintErrors.usbFailed()));
    child.stdin.end(payload);
  });
}

export interface UsbRawWindowsOptions {
  command?: string;
  timeoutMs?: number;
  /** Fake-spawn testing. */
  spawnImpl?: typeof spawn;
}

/**
 * Windows USB RAW: no shell string interpolation. PowerShell -Command is constant;
 * printer name passed as argv; payload written to a temp file.
 */
export async function sendUsbRawWindows(
  printerName: string,
  payload: Buffer,
  opts: UsbRawWindowsOptions = {},
): Promise<void> {
  const { command = "powershell.exe", timeoutMs = 15000, spawnImpl = spawn } = opts;
  const name = validateUsbPrinterName(printerName);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cashier-raw-"));
  const file = path.join(dir, "payload.raw");
  fs.writeFileSync(file, payload);
  const psCommand =
    "$ErrorActionPreference = 'Stop'; " +
    "Copy-Item -LiteralPath $args[0] -Destination (\"\\\\localhost\\\" + $args[1])";
  return new Promise<void>((resolve, reject) => {
    const child = spawnImpl(
      command,
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", psCommand, file, name],
      { stdio: ["ignore", "ignore", "ignore"], shell: false },
    );
    let done = false;
    const cleanup = () => {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    };
    const finish = (err?: AppError) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      cleanup();
      if (err) {
        child.kill();
        reject(err);
      } else resolve();
    };
    const timer = setTimeout(() => finish(PrintErrors.timeout()), timeoutMs);
    child.once("error", () => finish(PrintErrors.usbFailed()));
    child.once("close", (code) => finish(code === 0 ? undefined : PrintErrors.usbFailed()));
  });
}

/** LAN TCP; USB: Windows RAW on win32, CUPS `lp` on darwin/linux. */
export const defaultSender: Sender = async (target, payload) => {
  if (target.kind === "usb") {
    if (process.platform === "win32") {
      await sendUsbRawWindows(target.name, payload);
      return;
    }
    await sendUsbCups(target.name, payload);
    return;
  }
  await sendTcp(target.host, target.port, payload);
};
