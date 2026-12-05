import { idempotentWrite } from "./idempotentWrite.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  customerCreateSchema,
  customerDebtsResultSchema,
  customerListResultSchema,
  customerListSchema,
  customerOpeningCreateSchema,
  customerPaymentCreateSchema,
  customerPaymentResultSchema,
  customerStatementQuerySchema,
  customerStatementSchema,
  customerStatusSchema,
  customerSummarySchema,
  customerUpdateSchema,
  paginationSchema,
} from "@cashier/shared";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as service from "../services/customersService.js";

type Guard = (request: FastifyRequest) => Promise<void>;

function id(request: FastifyRequest): number {
  const value = Number((request.params as { id: string }).id);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}

export function registerCustomersRoutes(
  app: FastifyInstance,
  deps: { db: Db; requireOwner: Guard },
): void {
  const { db, requireOwner } = deps;
  const guard = { preHandler: requireOwner };

  app.get("/api/v1/customers", guard, async (request) => {
    const input = customerListSchema.parse(request.query);
    return customerListResultSchema.parse(
      service.getCustomers(db, {
        search: input.search,
        status: input.status,
        dueOnly: input.due_only,
        page: input.page,
        pageSize: input.page_size,
      }),
    );
  });
  app.post("/api/v1/customers", guard, async (request, reply) =>
    reply
      .status(201)
      .send(service.createCustomer(db, customerCreateSchema.parse(request.body))),
  );
  app.get("/api/v1/customers/debts", guard, async (request) => {
    const input = paginationSchema.parse(request.query);
    return customerDebtsResultSchema.parse(
      service.getCustomerDebts(db, { page: input.page, pageSize: input.page_size }),
    );
  });
  app.patch("/api/v1/customers/:id", guard, async (request) =>
    service.updateCustomer(
      db,
      id(request),
      customerUpdateSchema.parse(request.body),
    ),
  );
  app.patch("/api/v1/customers/:id/status", guard, async (request) =>
    service.setCustomerStatus(
      db,
      id(request),
      customerStatusSchema.parse(request.body),
    ),
  );
  app.post("/api/v1/customers/:id/opening", guard, async (request, reply) =>
    reply
      .status(201)
      .send(
        idempotentWrite(db, request, () => service.createCustomerOpening(
          db,
          id(request),
          customerOpeningCreateSchema.parse(request.body),
        )),
      ),
  );
  app.get("/api/v1/customers/:id/summary", guard, async (request) =>
    customerSummarySchema.parse(
      service.getCustomerSummary(db, id(request)),
    ),
  );
  app.get("/api/v1/customers/:id/statement", guard, async (request) =>
    customerStatementSchema.parse(
      service.getCustomerStatement(
        db,
        id(request),
        customerStatementQuerySchema.parse(request.query),
      ),
    ),
  );
  app.post("/api/v1/customers/:id/collections", guard, async (request) =>
    customerPaymentResultSchema.parse(
      idempotentWrite(db, request, () => service.collectCustomer(
        db,
        id(request),
        customerPaymentCreateSchema.parse(request.body),
      )),
    ),
  );
}
