import type { FastifyInstance, FastifyRequest } from "fastify";
import { updateSettingsSchema } from "@cashier/shared";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import { calibrateLabelPaper, previewTestReceipt, previewTestSticker, printRepairReceipt, printRepairSticker, printSaleReceipt, printTestReceipt, printTestSticker } from "../services/print/printService.js";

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

  // Live previews: render PNG only. Nothing is sent to any printer. Staff-level like other print routes.
  // Body = optional partial settings overrides (only existing keys; unknown keys rejected), merged over saved settings.
  app.post("/api/v1/print/preview/receipt", async (request, reply) => {
    const overrides = updateSettingsSchema.parse(request.body ?? {});
    const png = await previewTestReceipt(deps.db, overrides, deps.imageDir);
    return reply.type("image/png").send(png);
  });
  app.post("/api/v1/print/preview/sticker", async (request, reply) => {
    const overrides = updateSettingsSchema.parse(request.body ?? {});
    const png = await previewTestSticker(deps.db, overrides, deps.imageDir);
    return reply.type("image/png").send(png);
  });
  app.post("/api/v1/print/test", async () =>
    printTestReceipt(deps.db, { imageDir: deps.imageDir }),
  );
}
