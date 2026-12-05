import { idempotentWrite } from "./idempotentWrite.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  supplierCreateSchema,
  supplierListSchema,
  supplierPaymentCreateSchema,
  supplierStatusSchema,
  supplierPurchasesQuerySchema,
  supplierReportRangeSchema,
  supplierStatementQuerySchema,
  supplierStatementSchema,
  supplierSummarySchema,
  supplierScheduleListSchema,
  supplierOverdueAlertSchema,
  supplierTopProductsSchema,
  supplierPhonesQuerySchema,
  supplierScheduleCancelSchema,
  supplierScheduleCreateSchema,
  supplierSchedulePostponeSchema,
  supplierScheduleUpdateSchema,
  supplierUpdateSchema,
} from "@cashier/shared";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as service from "../services/suppliersService.js";
import * as supplierPayments from "../services/supplierPaymentsService.js";
import {
  SupplierPaymentScheduleService,
  cairoDay,
} from "../services/supplierPaymentScheduleService.js";
import { registerIndividualPurchasesRoutes } from "./individualPurchasesRoutes.js";

type Guard = (request: FastifyRequest) => Promise<void>;
function id(request: FastifyRequest): number {
  const value = Number((request.params as { id: string }).id);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}
function scheduleId(request: FastifyRequest): number {
  const value = Number((request.params as { scheduleId: string }).scheduleId);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}

export function registerSuppliersRoutes(
  app: FastifyInstance,
  deps: { db: Db; requireOwner: Guard; scheduleNow?: () => number },
): void {
  const { db, requireOwner } = deps;
  const schedules = new SupplierPaymentScheduleService(
    db,
    deps.scheduleNow ?? Date.now,
  );
  app.get(
    "/api/v1/suppliers",
    { preHandler: requireOwner },
    async (request) => {
      const input = supplierListSchema.parse(request.query);
      return service.getSuppliers(db, {
        ...input,
        today: cairoDay((deps.scheduleNow ?? Date.now)()),
      });
    },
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
      supplierSummarySchema.parse(
        service.getSupplierSummary(
          db,
          id(request),
          supplierReportRangeSchema.parse(request.query),
        ),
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
      idempotentWrite(db, request, () => supplierPayments.paySupplier(
        db,
        id(request),
        supplierPaymentCreateSchema.parse(request.body),
      )),
  );
  app.get(
    "/api/v1/suppliers/:id/statement",
    { preHandler: requireOwner },
    async (request) =>
      supplierStatementSchema.parse(
        supplierPayments.getSupplierStatement(
          db,
          id(request),
          supplierStatementQuerySchema.parse(request.query),
        ),
      ),
  );
  app.get(
    "/api/v1/suppliers/debts",
    { preHandler: requireOwner },
    async () => supplierPayments.getSupplierDebts(db),
  );

  // Supplier payment schedule: planning rows only; real payments stay in paySupplier().
  app.get(
    "/api/v1/suppliers/schedule/overdue-alert",
    { preHandler: requireOwner },
    async () => supplierOverdueAlertSchema.parse(schedules.overdueAlert()),
  );
  app.get(
    "/api/v1/suppliers/:id/schedule",
    { preHandler: requireOwner },
    async (request) => supplierScheduleListSchema.parse(schedules.list(id(request))),
  );
  app.post(
    "/api/v1/suppliers/:id/schedule",
    { preHandler: requireOwner },
    async (request, reply) =>
      reply
        .status(201)
        .send(
          schedules.create(
            id(request),
            supplierScheduleCreateSchema.parse(request.body),
          ),
        ),
  );
  app.patch(
    "/api/v1/suppliers/:id/schedule/:scheduleId",
    { preHandler: requireOwner },
    async (request) =>
      schedules.update(
        id(request),
        scheduleId(request),
        supplierScheduleUpdateSchema.parse(request.body),
      ),
  );
  app.post(
    "/api/v1/suppliers/:id/schedule/:scheduleId/postpone",
    { preHandler: requireOwner },
    async (request) =>
      schedules.postpone(
        id(request),
        scheduleId(request),
        supplierSchedulePostponeSchema.parse(request.body),
      ),
  );
  app.post(
    "/api/v1/suppliers/:id/schedule/:scheduleId/cancel",
    { preHandler: requireOwner },
    async (request) =>
      schedules.cancel(
        id(request),
        scheduleId(request),
        supplierScheduleCancelSchema.parse(request.body ?? {}),
      ),
  );

  // Registered here so app.ts does not need to change; can be moved later.
  registerIndividualPurchasesRoutes(app, deps);
}
