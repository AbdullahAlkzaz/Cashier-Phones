import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  supplierCreateSchema,
  supplierListSchema,
  supplierPaymentCreateSchema,
  supplierStatusSchema,
  supplierPurchasesQuerySchema,
  supplierReportRangeSchema,
  supplierTopProductsSchema,
  supplierPhonesQuerySchema,
  supplierUpdateSchema,
} from "@cashier/shared";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as service from "../services/suppliersService.js";
import * as supplierPayments from "../services/supplierPaymentsService.js";
import { registerIndividualPurchasesRoutes } from "./individualPurchasesRoutes.js";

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

  app.get(
    "/api/v1/suppliers/:id/summary",
    { preHandler: requireOwner },
    async (request) =>
      service.getSupplierSummary(
        db,
        id(request),
        supplierReportRangeSchema.parse(request.query),
      ),
  );
  app.get(
    "/api/v1/suppliers/:id/purchases",
    { preHandler: requireOwner },
    async (request) =>
      service.getSupplierPurchases(
        db,
        id(request),
        supplierPurchasesQuerySchema.parse(request.query),
      ),
  );
  app.get(
    "/api/v1/suppliers/:id/top-products",
    { preHandler: requireOwner },
    async (request) =>
      service.getSupplierTopProducts(
        db,
        id(request),
        supplierTopProductsSchema.parse(request.query),
      ),
  );
  app.get(
    "/api/v1/suppliers/:id/phones",
    { preHandler: requireOwner },
    async (request) =>
      service.getSupplierPhones(
        db,
        id(request),
        supplierPhonesQuerySchema.parse(request.query),
      ),
  );

  // Part B: pay supplier debt + statement. Staff never see supplier balances.
  app.post(
    "/api/v1/suppliers/:id/payments",
    { preHandler: requireOwner },
    async (request) =>
      supplierPayments.paySupplier(
        db,
        id(request),
        supplierPaymentCreateSchema.parse(request.body),
      ),
  );
  app.get(
    "/api/v1/suppliers/:id/statement",
    { preHandler: requireOwner },
    async (request) => supplierPayments.getSupplierStatement(db, id(request)),
  );
  app.get(
    "/api/v1/suppliers/debts",
    { preHandler: requireOwner },
    async () => supplierPayments.getSupplierDebts(db),
  );

  // Registered here so app.ts does not need to change; can be moved later.
  registerIndividualPurchasesRoutes(app, deps);
}
