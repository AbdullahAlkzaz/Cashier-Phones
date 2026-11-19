import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  supplierCreateSchema,
  supplierListSchema,
  supplierStatusSchema,
  supplierUpdateSchema,
} from "@cashier/shared";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as service from "../services/suppliersService.js";

type Guard = (request: FastifyRequest) => Promise<void>;
function id(request: FastifyRequest): number {
  const value = Number((request.params as { id: string }).id);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}

export function registerSuppliersRoutes(
  app: FastifyInstance,
  deps: { db: Db; requireOwner: Guard },
): void {
  const { db, requireOwner } = deps;
  app.get(
    "/api/v1/suppliers",
    { preHandler: requireOwner },
    async (request) =>
      service.getSuppliers(db, supplierListSchema.parse(request.query)),
  );
  app.post(
    "/api/v1/suppliers",
    { preHandler: requireOwner },
    async (request, reply) =>
      reply
        .status(201)
        .send(service.createSupplier(db, supplierCreateSchema.parse(request.body))),
  );
  app.patch(
    "/api/v1/suppliers/:id",
    { preHandler: requireOwner },
    async (request) =>
      service.updateSupplier(
        db,
        id(request),
        supplierUpdateSchema.parse(request.body),
      ),
  );
  app.patch(
    "/api/v1/suppliers/:id/status",
    { preHandler: requireOwner },
    async (request) =>
      service.setSupplierStatus(
        db,
        id(request),
        supplierStatusSchema.parse(request.body),
      ),
  );
}
