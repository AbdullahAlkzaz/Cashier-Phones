import { startServer, stopServer } from "../../../server/src/runtime.js";
import { parseServerMessage } from "./serverProtocol.js";

const port = process.parentPort;
if (!port) throw new Error("serverProcess must run inside an Electron utilityProcess");

let stopping: Promise<void> | undefined;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function shutdown(code = 0): void {
  if (stopping) return;
  stopping = stopServer()
    .then(() => {
      process.exit(code);
    })
    .catch((error: unknown) => {
      console.error("Cashier server shutdown failed:", messageOf(error));
      process.exit(1);
    });
}

port.on("message", (value: unknown) => {
  const message = parseServerMessage(value);
  if (message?.type === "shutdown") shutdown(0);
});
process.on("SIGTERM", () => shutdown(0));
process.on("SIGINT", () => shutdown(0));

process.on("uncaughtException", (error) => {
  port.postMessage({ type: "error", message: messageOf(error) });
  shutdown(1);
});

startServer()
  .then((runtime) => {
    console.log(`Cashier server listening on ${runtime.address}`);
    port.postMessage({
      type: "ready",
      address: runtime.address,
      ...(runtime.loopbackAddress ? { loopbackAddress: runtime.loopbackAddress } : {}),
    });
  })
  .catch((error: unknown) => {
    const message = messageOf(error);
    port.postMessage({ type: "error", message });
    console.error("Cashier server startup failed:", message);
    process.exit(1);
  });
