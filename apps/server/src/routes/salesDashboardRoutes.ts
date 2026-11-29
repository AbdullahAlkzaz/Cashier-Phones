import type { FastifyInstance, FastifyRequest } from "fastify";
import { saleListSchema, salesDashboardListSchema } from "@cashier/shared";
import type { Db } from "../db/index.js";
import { requestAuth } from "../auth/requestContext.js";
import * as service from "../services/salesDashboardService.js";

function scope(db: Db, request: FastifyRequest, isOwner: boolean, now?: number) {
  const ctx = requestAuth(request);
  return service.scopeFor(db, {
    isOwner: isOwner || Boolean(ctx?.isOwnerSession || ctx?.elevated),
    userId: ctx?.userId ?? null,
    now,
  });
}

/** Read-only list/cards for the sales dashboard. Registered before /sales/:id. */
export function registerSalesDashboardRoutes(
  app: FastifyInstance,
  deps: { db: Db; requireOwner: (req: FastifyRequest) => Promise<void>; isOwner: (req: FastifyRequest) => boolean; now?: () => number },
): void {
  const { db } = deps;
  app.get(
    "/api/v1/sales/dashboard/summary",
    { preHandler: deps.requireOwner },
    async (request) => {
      const now = deps.now?.() ?? Date.now();
      return service.getSalesDashboardSummary(
        db,
        scope(db, request, deps.isOwner(request), now),
        now,
      );
    },
  );
  app.get(
    "/api/v1/sales/dashboard/returns",
    { preHandler: deps.requireOwner },
    async (request) =>
      service.getSalesDashboardReturns(
        db,
        saleListSchema.parse(request.query),
        scope(db, request, deps.isOwner(request), deps.now?.()),
      ),
  );
  app.get(
    "/api/v1/sales/dashboard/sellers",
    { preHandler: deps.requireOwner },
    async () => service.getSellers(db),
  );
  app.get(
    "/api/v1/sales/dashboard/filters",
    { preHandler: deps.requireOwner },
    async () => service.getDashboardFilters(db),
  );
  app.get(
    "/api/v1/sales/dashboard",
    { preHandler: deps.requireOwner },
    async (request) =>
      service.getSalesDashboard(
        db,
        salesDashboardListSchema.parse(request.query),
        scope(db, request, deps.isOwner(request), deps.now?.()),
      ),
  );
}
