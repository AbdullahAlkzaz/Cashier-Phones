import type { FastifyInstance, FastifyRequest } from "fastify";
import { saleCreateSchema, saleListSchema } from "@cashier/shared";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as service from "../services/salesService.js";

function id(request: FastifyRequest): number {
  const value = Number((request.params as { id: string }).id);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}

export function registerSalesRoutes(app: FastifyInstance, db: Db): void {
  app.get("/api/v1/sales", async (request) =>
    service.getSales(db, saleListSchema.parse(request.query)),
  );
  app.get("/api/v1/sales/:id", async (request) =>
    service.getSaleById(db, id(request)),
  );
  app.post("/api/v1/sales", async (request, reply) =>
    reply
      .status(201)
      .send(service.createSale(db, saleCreateSchema.parse(request.body))),
  );
}
