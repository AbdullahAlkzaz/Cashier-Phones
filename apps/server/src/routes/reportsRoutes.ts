import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  canWithContext,
  isAuthEnforced,
  requestAuth,
} from "../auth/requestContext.js";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import {
  getCashReport,
  getDebtsReport,
  getInventoryReport,
  getProfitReport,
  getPurchasesReport,
  getRepairsReport,
  getReportsContext,
  getSalesReport,
  resolvePeriod,
} from "../services/reportsService.js";

function periodQuery(request: FastifyRequest): { date_from?: string; date_to?: string } {
  return request.query as { date_from?: string; date_to?: string };
}

/**
 * ROUTE_PERMISSIONS holds one permission per route. The profit and purchases reports
 * also need view.cost, so this route-level guard adds the second check without changing the
 * global permission map or the shared auth flow.
 */
function requireViewCost(db: Db) {
  return async (request: FastifyRequest): Promise<void> => {
    if (!isAuthEnforced(db)) return;
    const ctx = requestAuth(request);
    if (!ctx || !canWithContext(ctx, "view.cost"))
      throw Errors.permissionRequired();
  };
}

/** Read-only reports. Each endpoint reuses the shared period resolver. */
export function registerReportsRoutes(
  app: FastifyInstance,
  deps: {
    db: Db;
    /** Supplier balances need tab.suppliers.account; absent means hidden. */
    canViewSupplierBalances?: (req: FastifyRequest) => boolean;
    /** Cash report shows balances: owner only. Absent means denied. */
    requireOwner?: (req: FastifyRequest) => Promise<void>;
  },
): void {
  app.get("/api/v1/reports/context", async () => getReportsContext());

  app.get("/api/v1/reports/sales", async (request) => {
    const query = periodQuery(request);
    const period = resolvePeriod(query.date_from ?? "", query.date_to ?? "");
    return getSalesReport(deps.db, period);
  });

  app.get(
    "/api/v1/reports/profit",
    { preHandler: requireViewCost(deps.db) },
    async (request) => {
      const query = periodQuery(request);
      const period = resolvePeriod(query.date_from ?? "", query.date_to ?? "");
      return getProfitReport(deps.db, period);
    },
  );

  app.get(
    "/api/v1/reports/purchases",
    { preHandler: requireViewCost(deps.db) },
    async (request) => {
      const query = periodQuery(request);
      const period = resolvePeriod(query.date_from ?? "", query.date_to ?? "");
      return getPurchasesReport(deps.db, period);
    },
  );

  app.get("/api/v1/reports/debts", async (request) => {
    const q = request.query as { page?: string; page_size?: string };
    const page = Math.max(1, Number(q.page ?? "1") || 1);
    const pageSize = Math.min(100, Math.max(1, Number(q.page_size ?? "20") || 20));
    return getDebtsReport(deps.db, {
      page,
      pageSize,
      includeSuppliers: deps.canViewSupplierBalances?.(request) ?? false,
    });
  });

  app.get("/api/v1/reports/repairs", async (request) => {
    const query = periodQuery(request);
    const period = resolvePeriod(query.date_from ?? "", query.date_to ?? "");
    return getRepairsReport(deps.db, period);
  });

  app.get(
    "/api/v1/reports/cash",
    {
      preHandler: async (request: FastifyRequest): Promise<void> => {
        if (!deps.requireOwner) throw Errors.permissionRequired();
        await deps.requireOwner(request);
      },
    },
    async (request) => {
      const query = periodQuery(request);
      const period = resolvePeriod(query.date_from ?? "", query.date_to ?? "");
      return getCashReport(deps.db, period);
    },
  );

  app.get("/api/v1/reports/inventory", async (request) => {
    const q = request.query as { page?: string; page_size?: string };
    const page = Math.max(1, Number(q.page ?? "1") || 1);
    const pageSize = Math.min(100, Math.max(1, Number(q.page_size ?? "20") || 20));
    return getInventoryReport(deps.db, page, pageSize);
  });
}
