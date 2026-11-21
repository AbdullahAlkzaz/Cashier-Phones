import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  adjustmentCreateSchema,
  closingCreateSchema,
  closingListSchema,
  closingReviewSchema,
  expenseCreateSchema,
  ledgerQuerySchema,
} from "@cashier/shared";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as service from "../services/accountsService.js";

export interface AccountsRouteDeps {
  db: Db;
  requireOwner: (req: FastifyRequest) => Promise<void>;
  isOwner: (req: FastifyRequest) => boolean;
  deviceName: (req: FastifyRequest) => string | undefined;
}

function numericParam(request: FastifyRequest, name: string): number {
  const value = Number((request.params as Record<string, string>)[name]);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}

export function registerAccountsRoutes(app: FastifyInstance, deps: AccountsRouteDeps): void {
  const { db, requireOwner, isOwner, deviceName } = deps;
  const owner = { preHandler: requireOwner };
  const P = "/api/v1/accounts";

  // Owner: balances, ledger, expenses, adjustments, review
  app.get(P, owner, async () => service.getAccounts(db));
  app.get(`${P}/:code/transactions`, owner, async (req) =>
    service.getLedger(db, (req.params as { code: string }).code, ledgerQuerySchema.parse(req.query)),
  );
  app.get(`${P}/expense-categories`, owner, async () => service.getExpenseCategories(db));
  app.post(`${P}/expenses`, owner, async (req, reply) =>
    reply
      .status(201)
      .send(service.addExpense(db, expenseCreateSchema.parse(req.body), { deviceName: deviceName(req) })),
  );
  app.post(`${P}/adjustments`, owner, async (req, reply) =>
    reply
      .status(201)
      .send(service.addAdjustment(db, adjustmentCreateSchema.parse(req.body), { deviceName: deviceName(req) })),
  );
  app.get(`${P}/closings`, owner, async (req) => service.listClosings(db, closingListSchema.parse(req.query)));
  app.get(`${P}/closings/alerts`, owner, async () => service.getClosingAlerts(db));
  app.post(`${P}/closings/:id/review`, owner, async (req) =>
    service.reviewClosing(db, numericParam(req, "id"), closingReviewSchema.parse(req.body ?? {}).note, {
      deviceName: deviceName(req),
    }),
  );

  // Staff: blind daily closing
  app.get(`${P}/closing/today`, async (req) => service.getClosingStatus(db, { isOwner: isOwner(req) }));
  app.post(`${P}/closings`, async (req, reply) =>
    reply.status(201).send(
      service.createClosing(db, closingCreateSchema.parse(req.body), {
        isOwner: isOwner(req),
        deviceName: deviceName(req),
      }),
    ),
  );
}
