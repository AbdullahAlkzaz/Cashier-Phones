import type { FastifyInstance } from "fastify";
import type { Db } from "../db/index.js";
import {
  getReportsContext,
  getSalesReport,
  resolvePeriod,
} from "../services/reportsService.js";

/** Read-only reports. Each endpoint reuses the shared period resolver. */
export function registerReportsRoutes(
  app: FastifyInstance,
  deps: { db: Db },
): void {
  app.get("/api/v1/reports/context", async () => getReportsContext());

  app.get("/api/v1/reports/sales", async (request) => {
    const query = request.query as { date_from?: string; date_to?: string };
    const period = resolvePeriod(query.date_from ?? "", query.date_to ?? "");
    return getSalesReport(deps.db, period);
  });
}
