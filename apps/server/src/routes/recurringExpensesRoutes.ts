import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  recurringExpenseCreateSchema,
  recurringExpensePaySchema,
  recurringExpenseSkipSchema,
  recurringExpenseUpdateSchema,
} from "@cashier/shared";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as service from "../services/recurringExpensesService.js";
import { idempotentWrite } from "./idempotentWrite.js";

export interface RecurringExpensesRouteDeps {
  db: Db;
  requireOwner: (req: FastifyRequest) => Promise<void>;
  deviceName: (req: FastifyRequest) => string | undefined;
}

function idParam(request: FastifyRequest): number {
  const value = Number((request.params as Record<string, string>).id);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}

export function registerRecurringExpensesRoutes(
  app: FastifyInstance,
  deps: RecurringExpensesRouteDeps,
): void {
  const { db, requireOwner, deviceName } = deps;
  const owner = { preHandler: requireOwner };
  const P = "/api/v1/recurring-expenses";
  const ctx = (req: FastifyRequest) => ({ isOwner: true, deviceName: deviceName(req) });

  app.get(`${P}/due`, owner, async (req) => service.listDueRecurring(db, ctx(req)));
  app.get(P, owner, async (req) => service.listRecurring(db, ctx(req)));
  app.get(`${P}/:id`, owner, async (req) => service.getRecurring(db, idParam(req), ctx(req)));

  app.post(P, owner, async (req, reply) =>
    reply
      .status(201)
      .send(
        service.createRecurring(
          db,
          recurringExpenseCreateSchema.parse(req.body),
          ctx(req),
        ),
      ),
  );
  app.patch(`${P}/:id`, owner, async (req) =>
    service.updateRecurring(
      db,
      idParam(req),
      recurringExpenseUpdateSchema.parse(req.body),
      ctx(req),
    ),
  );
  app.post(`${P}/:id/deactivate`, owner, async (req) =>
    service.deactivateRecurring(db, idParam(req), ctx(req)),
  );
  app.post(`${P}/:id/pay`, owner, async (req) =>
    idempotentWrite(db, req, () => service.payRecurring(
      db,
      idParam(req),
      recurringExpensePaySchema.parse(req.body),
      ctx(req),
    )),
  );
  app.post(`${P}/:id/skip`, owner, async (req) =>
    service.skipRecurring(
      db,
      idParam(req),
      recurringExpenseSkipSchema.parse(req.body),
      ctx(req),
    ),
  );
}
