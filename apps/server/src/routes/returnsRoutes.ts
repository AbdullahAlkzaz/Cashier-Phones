import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  purchaseReturnCreateSchema,
  saleListSchema,
  saleReturnCreateSchema,
} from "@cashier/shared";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as service from "../services/returnsService.js";

type Guard = (request: FastifyRequest) => Promise<void>;
function id(request: FastifyRequest): number {
  const value = Number((request.params as { id: string }).id);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}

export function registerReturnsRoutes(
  app: FastifyInstance,
  deps: {
    db: Db;
    requireOwner: Guard;
    isOwner: (req: FastifyRequest) => boolean;
  },
): void {
  const { db, requireOwner, isOwner } = deps;

  // Sales returns: staff operation (like sales), audit-logged.
  app.get("/api/v1/sales/:id/returnable", async (request) =>
    service.getReturnableSaleItems(db, id(request)),
  );
  app.get("/api/v1/sale-returns", async (request) =>
    service.getSaleReturns(db, saleListSchema.parse(request.query)),
  );
  app.get("/api/v1/sale-returns/:id", async (request) =>
    service.getSaleReturnById(db, id(request)),
  );
  app.post("/api/v1/sale-returns", async (request, reply) =>
    reply
      .status(201)
      .send(
        service.createSaleReturn(db, saleReturnCreateSchema.parse(request.body)),
      ),
  );

  // Purchase returns: cost data, so owner only (same as all purchase routes).
  app.get(
    "/api/v1/purchases/:id/returnable",
    { preHandler: requireOwner },
    async (request) => service.getReturnablePurchaseItems(db, id(request)),
  );
  app.get(
    "/api/v1/purchase-returns",
    { preHandler: requireOwner },
    async (request) =>
      service.getPurchaseReturns(db, saleListSchema.parse(request.query)),
  );
  app.get(
    "/api/v1/purchase-returns/:id",
    { preHandler: requireOwner },
    async (request) => service.getPurchaseReturnById(db, id(request)),
  );
  app.post(
    "/api/v1/purchase-returns",
    { preHandler: requireOwner },
    async (request, reply) =>
      reply
        .status(201)
        .send(
          service.createPurchaseReturn(
            db,
            purchaseReturnCreateSchema.parse(request.body),
            { isOwner: isOwner(request) },
          ),
        ),
  );
}
