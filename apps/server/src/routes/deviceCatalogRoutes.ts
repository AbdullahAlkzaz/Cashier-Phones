import type { FastifyInstance } from "fastify";
import { deviceCatalogSearchQuerySchema } from "@cashier/shared";
import type { Db } from "../db/index.js";
import * as service from "../services/deviceCatalogService.js";

export function registerDeviceCatalogRoutes(
  app: FastifyInstance,
  deps: { db: Db },
): void {
  const { db } = deps; // access enforced by global route-permission hook (page.repairs)

  app.get("/api/v1/device-catalog/search", async (request) => {
    const input = deviceCatalogSearchQuerySchema.parse(request.query);
    return service.searchDeviceCatalog(db, input);
  });
}
