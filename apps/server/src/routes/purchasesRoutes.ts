import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  purchaseCreateSchema,
  purchaseListSchema,
  purchaseUpdateSchema,
} from "@cashier/shared";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as service from "../services/purchasesService.js";

type Guard = (request: FastifyRequest) => Promise<void>;
function id(request: FastifyRequest): number {
  const value = Number((request.params as { id: string }).id);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}

export function registerPurchasesRoutes(
  app: FastifyInstance,
  deps: {
    db: Db;
    requireOwner: Guard;
    isOwner: (req: FastifyRequest) => boolean;
    now?: () => number;
  },
): void {
  app.get("/api/v1/purchases", async (request) =>
    service.getPurchases(deps.db, purchaseListSchema.parse(request.query)),
  );
  // Read-only cards; registered before /:id so "summary" is never parsed as an invoice id.
  app.get(
    "/api/v1/purchases/summary",
    { preHandler: deps.requireOwner },
    async () => service.getPurchaseOverview(deps.db, deps.now?.()),
  );
  app.get("/api/v1/purchases/:id", async (request) =>
    service.getPurchaseById(deps.db, id(request)),
  );
  app.patch(
    "/api/v1/purchases/:id",
    { preHandler: deps.requireOwner },
    async (request) =>
      service.updatePurchase(
        deps.db,
        id(request),
        purchaseUpdateSchema.parse(request.body),
      ),
  );
  app.post(
    "/api/v1/purchases",
    { preHandler: deps.requireOwner },
    async (request, reply) =>
      reply
        .status(201)
        .send(
          service.createPurchase(
            deps.db,
            purchaseCreateSchema.parse(request.body),
            { isOwner: deps.isOwner(request) },
          ),
        ),
  );
  // Part B: void a posted purchase invoice (owner password; blocked while later payments exist).
  app.post(
    "/api/v1/purchases/:id/void",
    { preHandler: deps.requireOwner },
    async (request) => service.voidPurchase(deps.db, id(request)),
  );
}
