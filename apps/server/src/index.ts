import { startServer, stopServer } from "./runtime.js";

const runtime = await startServer();
console.log(`Cashier server on ${runtime.address}`);

let shuttingDown = false;
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  await stopServer();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
