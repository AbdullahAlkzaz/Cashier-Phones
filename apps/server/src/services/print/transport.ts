import net from "node:net";
import { spawn } from "node:child_process";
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
    new AppError(400, "PRINTER_USB_BAD_NAME", "اسم الطابعة غير صحيح. استخدم الاسم الظاهر في lpstat -p"),
  usbFailed: () =>
    new AppError(502, "PRINTER_USB_FAILED", "تعذر الطباعة على طابعة USB. تأكد أنها متصلة ومضافة للجهاز"),
  unreachable: () =>
    new AppError(502, "PRINTER_UNREACHABLE", "تعذر الاتصال بالطابعة. تأكد أنها تعمل ومتصلة بالشبكة"),
  timeout: () =>
    new AppError(504, "PRINTER_TIMEOUT", "الطابعة لا ترد. تأكد أنها تعمل ومتصلة بالشبكة"),
  saleVoided: () =>
    new AppError(409, "SALE_VOIDED", "لا يمكن طباعة فاتورة ملغاة"),
};

/** Reads printer settings (receipt_printer_* / label_printer_*). */
export function resolvePrinter(
  settings: Record<string, string | undefined>,
  prefix: "receipt_printer" | "label_printer",
): PrinterTarget {
  const connection = (settings[`${prefix}_connection`] ?? "lan").trim();
  if (connection === "usb") return { kind: "usb", name: (settings[`${prefix}_usb_name`] ?? "").trim() };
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

export function sendTcp(host: string, port: number, payload: Buffer, opts: TcpOptions = {}): Promise<void> {
  const { timeoutMs = 8000, graceMs = 1500 } = opts;
  return new Promise<void>((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let done = false;
    let timer: NodeJS.Timeout | undefined;
    let grace: NodeJS.Timeout | undefined;
    const finish = (err?: AppError) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (grace) clearTimeout(grace);
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };
    timer = setTimeout(() => finish(PrintErrors.timeout()), timeoutMs);
    socket.once("error", () => finish(PrintErrors.unreachable()));
    socket.once("close", () => finish());
    socket.once("connect", () => {
      socket.write(payload, (err) => {
        if (err) return finish(PrintErrors.unreachable());
        socket.end(() => {
          // Data is flushed. Let the printer close first; do not hang if it never does.
          grace = setTimeout(() => finish(), graceMs);
        });
      });
    });
  });
}

/** macOS/Linux: send raw bytes to a CUPS queue (`lp -o raw`). The queue name is the receipt_printer_usb_name setting. */
export function sendUsbCups(
  queue: string,
  payload: Buffer,
  opts: { command?: string; timeoutMs?: number } = {},
): Promise<void> {
  const { command = "lp", timeoutMs = 15000 } = opts;
  if (!queue) return Promise.reject(PrintErrors.usbNotConfigured());
  // execFile-style args (no shell), but still restrict the name to CUPS-safe characters.
  if (!/^[A-Za-z0-9_.-]{1,127}$/.test(queue)) return Promise.reject(PrintErrors.usbBadName());
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, ["-d", queue, "-o", "raw"], { stdio: ["pipe", "ignore", "ignore"] });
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

export const defaultSender: Sender = async (target, payload) => {
  if (target.kind === "usb") return sendUsbCups(target.name, payload);
  await sendTcp(target.host, target.port, payload);
};
