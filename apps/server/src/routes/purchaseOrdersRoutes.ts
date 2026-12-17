import type { FastifyInstance } from "fastify";
import type { Db } from "../db/index.js";
import { Errors, AppError } from "../errors.js";
import { requestAuth } from "../auth/requestContext.js";
import * as service from "../services/purchaseOrdersService.js";

function id(raw: string, code = "INVALID_ID", msg = "المعرف غير صحيح"): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}

export function registerPurchaseOrdersRoutes(app: FastifyInstance, deps: { db: Db; isOwner: (req: any) => boolean }): void {
  app.get("/api/v1/purchase-orders", async (request) =>
    service.listPurchaseOrders(deps.db, request.query),
  );
  app.post("/api/v1/purchase-orders", async (request, reply) =>
    reply.status(201).send(service.createPurchaseOrder(deps.db, request.body)),
  );
  app.get("/api/v1/purchase-orders/:id", async (request) =>
    service.getPurchaseOrder(deps.db, id((request.params as { id: string }).id)),
  );
  app.patch("/api/v1/purchase-orders/:id", async (request) =>
    service.updatePurchaseOrder(deps.db, id((request.params as { id: string }).id), request.body),
  );
  app.post("/api/v1/purchase-orders/:id/cancel", async (request) =>
    service.cancelPurchaseOrder(deps.db, id((request.params as { id: string }).id)),
  );
  app.post("/api/v1/purchase-orders/:id/convert", async (request) => {
    const body = request.body as any;
    const extrasPresent = Boolean((body?.extras?.product_items?.length ?? 0) > 0 || (body?.extras?.phone_items?.length ?? 0) > 0);
    const auth = requestAuth(request);
    const perms = Array.isArray(auth?.permissions) ? auth.permissions : [];
    const canManage = deps.isOwner(request) || perms.includes("action.purchase_order.manage");
    if (extrasPresent && !canManage) {
      throw new AppError(403, "FORBIDDEN", "تحتاج صلاحية إدارة أوامر الشراء لإضافة أصناف وقت الاستلام");
    }
    return service.convertPurchaseOrder(
      deps.db,
      id((request.params as { id: string }).id),
      body,
      { isOwner: deps.isOwner(request), canManage },
    );
  });
  app.post("/api/v1/purchase-orders/:id/items", async (request) =>
    service.addPurchaseOrderItems(deps.db, id((request.params as { id: string }).id), request.body),
  );
  app.patch("/api/v1/purchase-orders/:id/items/:itemId", async (request) => {
    const params = request.params as { id: string; itemId: string };
    return service.updatePurchaseOrderItem(deps.db, id(params.id), id(params.itemId), request.body);
  });
  app.delete("/api/v1/purchase-orders/:id/items/:itemId", async (request, reply) => {
    const params = request.params as { id: string; itemId: string };
    const result = service.deletePurchaseOrderItem(deps.db, id(params.id), id(params.itemId));
    return reply.send(result);
  });
}
