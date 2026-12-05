import type { FastifyInstance, FastifyRequest } from "fastify";
import { saleCreateSchema, saleListSchema } from "@cashier/shared";
import { requestActor } from "../auth/requestContext.js";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as service from "../services/salesService.js";

type Guard = (request: FastifyRequest) => Promise<void>;

function id(request: FastifyRequest): number {
  const value = Number((request.params as { id: string }).id);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}

export function registerSalesRoutes(
  app: FastifyInstance,
  deps: { db: Db; requireOwner: Guard; requireCredit: Guard },
): void {
  const { db } = deps;
  app.get("/api/v1/sales", async (request) =>
    service.getSales(db, saleListSchema.parse(request.query)),
  );
  app.get("/api/v1/sales/:id", async (request) =>
    service.getSaleById(db, id(request)),
  );
  app.post(
    "/api/v1/sales",
    { preHandler: deps.requireCredit },
    async (request, reply) => {
      const actor = requestActor(request);
      const scope = `u:${actor.userId ?? 0}:d:${actor.deviceId ?? 0}`;
      const body = saleCreateSchema.parse(request.body);
      return reply.status(201).send(
        service.createSale(db, body, {
          scope,
          route: "/api/v1/sales",
        }),
      );
    },
  );
  app.post(
    "/api/v1/sales/:id/void",
    { preHandler: deps.requireOwner },
    async (request) => service.voidSale(db, id(request)),
  );
}
