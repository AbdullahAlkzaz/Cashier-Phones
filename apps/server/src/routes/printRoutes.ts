import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import { calibrateLabelPaper, printRepairReceipt, printRepairSticker, printSaleReceipt, printTestReceipt, printTestSticker } from "../services/print/printService.js";

function id(request: FastifyRequest): number {
  const value = Number((request.params as { id: string }).id);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}

export function registerPrintRoutes(
  app: FastifyInstance,
  deps: { db: Db; imageDir?: string },
): void {
  // Staff operations (no owner password): printing changes nothing in the books.
  app.post("/api/v1/print/sales/:id", async (request) =>
    printSaleReceipt(deps.db, id(request), { imageDir: deps.imageDir }),
  );
  app.post("/api/v1/print/repairs/:id", async (request) =>
    printRepairReceipt(deps.db, id(request), { imageDir: deps.imageDir }),
  );
  app.post("/api/v1/print/repairs/:id/sticker", async (request) =>
    printRepairSticker(deps.db, id(request), { imageDir: deps.imageDir }),
  );
  app.post("/api/v1/print/label-test", async () => printTestSticker(deps.db, { imageDir: deps.imageDir }));
  // "معايرة الورق": send TSPL GAPDETECT once; re-measures real label gap, prints nothing.
  app.post("/api/v1/print/label-calibrate", async () => calibrateLabelPaper(deps.db, { imageDir: deps.imageDir }));
  app.post("/api/v1/print/test", async () =>
    printTestReceipt(deps.db, { imageDir: deps.imageDir }),
  );
}
