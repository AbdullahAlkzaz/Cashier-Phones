import type { FastifyInstance, FastifyRequest } from "fastify";
import { updateSettingsSchema } from "@cashier/shared";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import { getSetting } from "../services/settingsService.js";
import { calibrateLabelPaper, previewTestReceipt, previewTestSticker, printCustomerCollectionReceipt, printRepairReceipt, printRepairSticker, printSaleReceipt, printTestReceipt, printTestSticker } from "../services/print/printService.js";

function id(request: FastifyRequest): number {
  const value = Number((request.params as { id: string }).id);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}
function transactionId(request: FastifyRequest): number {
  const value = Number((request.params as { transactionId: string }).transactionId);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}

type Guard = (request: FastifyRequest) => Promise<void>;

export function registerPrintRoutes(
  app: FastifyInstance,
  deps: { db: Db; imageDir?: string; requireOwner?: Guard },
): void {
  // Behaviour stays unchanged until rollout; the owner-only preHandler is allowed
  // on print routes only and never touches the printing logic.
  const ownerOnly = async (request: FastifyRequest) => {
    if (getSetting(deps.db, "auth_enforced") === "1")
      await deps.requireOwner?.(request);
  };

  // Staff operations (no owner password): printing changes nothing in the books.
  app.post("/api/v1/print/sales/:id", async (request) =>
    printSaleReceipt(deps.db, id(request), { imageDir: deps.imageDir }),
  );
  app.post("/api/v1/print/repairs/:id", async (request) =>
    printRepairReceipt(deps.db, id(request), { imageDir: deps.imageDir }),
  );
  app.post(
    "/api/v1/print/customers/:id/collections/:transactionId",
    async (request) =>
      printCustomerCollectionReceipt(
        deps.db,
        id(request),
        transactionId(request),
        { imageDir: deps.imageDir },
      ),
  );
  app.post("/api/v1/print/repairs/:id/sticker", async (request) =>
    printRepairSticker(deps.db, id(request), { imageDir: deps.imageDir }),
  );
  app.post("/api/v1/print/label-test", { preHandler: ownerOnly }, async () => printTestSticker(deps.db, { imageDir: deps.imageDir }));
  // "معايرة الورق": send TSPL GAPDETECT once; re-measures real label gap, prints nothing.
  app.post("/api/v1/print/label-calibrate", { preHandler: ownerOnly }, async () => calibrateLabelPaper(deps.db, { imageDir: deps.imageDir }));

  // Live previews: render PNG only. Nothing is sent to any printer.
  // Body = optional partial settings overrides (only existing keys; unknown keys rejected), merged over saved settings.
  app.post("/api/v1/print/preview/receipt", { preHandler: ownerOnly }, async (request, reply) => {
    const overrides = updateSettingsSchema.parse(request.body ?? {});
    const png = await previewTestReceipt(deps.db, overrides, deps.imageDir);
    return reply.type("image/png").send(png);
  });
  app.post("/api/v1/print/preview/sticker", { preHandler: ownerOnly }, async (request, reply) => {
    const overrides = updateSettingsSchema.parse(request.body ?? {});
    const png = await previewTestSticker(deps.db, overrides, deps.imageDir);
    return reply.type("image/png").send(png);
  });
  app.post("/api/v1/print/test", { preHandler: ownerOnly }, async () =>
    printTestReceipt(deps.db, { imageDir: deps.imageDir }),
  );
}
