import type { FastifyInstance } from "fastify";
import { getReportsContext } from "../services/reportsService.js";

/** Read-only reports context (period anchors). Actual report endpoints come in later tasks. */
export function registerReportsRoutes(app: FastifyInstance): void {
  app.get("/api/v1/reports/context", async () => getReportsContext());
}
