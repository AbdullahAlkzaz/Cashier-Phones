import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  individualLookupSchema,
  individualPurchaseListSchema,
} from "@cashier/shared";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as service from "../services/individualPurchasesService.js";

type Guard = (request: FastifyRequest) => Promise<void>;
function id(request: FastifyRequest): number {
  const value = Number((request.params as { id: string }).id);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}

export function registerIndividualPurchasesRoutes(
  app: FastifyInstance,
  deps: { db: Db; requireOwner: Guard },
): void {
  const { db, requireOwner } = deps;
  app.get(
    "/api/v1/individual-purchases",
    { preHandler: requireOwner },
    async (request) =>
      service.listIndividualPurchases(
        db,
        individualPurchaseListSchema.parse(request.query),
      ),
  );
  app.get(
    "/api/v1/individual-purchases/lookup",
    { preHandler: requireOwner },
    async (request) =>
      service.lookupSeller(db, individualLookupSchema.parse(request.query).phone),
  );
  app.get(
    "/api/v1/individual-purchases/:id",
    { preHandler: requireOwner },
    async (request) => service.getIndividualPurchase(db, id(request)),
  );
}
