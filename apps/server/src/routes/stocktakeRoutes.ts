import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  stocktakeApproveSchema,
  stocktakeCancelSchema,
  stocktakeCountProductSchema,
  stocktakeIdParamsSchema,
  stocktakeItemsQuerySchema,
  stocktakeListSchema,
  stocktakeOpenSchema,
  stocktakeScanPhoneSchema,
} from "@cashier/shared";
import type { Db } from "../db/index.js";
import * as service from "../services/stocktakeService.js";

type Guard = (request: FastifyRequest) => Promise<void>;
interface RouteDeps {
  db: Db;
  /** The app-wide bridge: an owner session, or (once auth is enforced) staff holding the route permission. */
  requireOwner: Guard;
}

const countId = (request: FastifyRequest): number => stocktakeIdParamsSchema.parse(request.params).id;

/**
 * Stocktake. Reads are page.stocktake; counting is action.stocktake.count; review, approval and
 * cancelling are action.stocktake.approve. The permission of every path lives in ROUTE_PERMISSIONS.
 */
export function registerStocktakeRoutes(app: FastifyInstance, { db, requireOwner }: RouteDeps): void {
  app.get("/api/v1/stocktake", async (request) => {
    const q = stocktakeListSchema.parse(request.query);
    return service.listCounts(db, q.page, q.page_size);
  });

  app.post("/api/v1/stocktake", { preHandler: requireOwner }, async (request, reply) => {
    const created = service.openCount(db, stocktakeOpenSchema.parse(request.body ?? {}));
    return reply.code(201).send(created);
  });

  app.get("/api/v1/stocktake/:id", async (request) => service.getCount(db, countId(request)));

  app.get("/api/v1/stocktake/:id/items", async (request) => {
    const q = stocktakeItemsQuerySchema.parse(request.query);
    return service.getItems(db, countId(request), {
      kind: q.kind,
      state: q.state,
      q: q.q,
      page: q.page,
      pageSize: q.page_size,
    });
  });

  app.post("/api/v1/stocktake/:id/products/count", { preHandler: requireOwner }, async (request) =>
    service.countProduct(db, countId(request), stocktakeCountProductSchema.parse(request.body)),
  );

  app.post("/api/v1/stocktake/:id/phones/scan", { preHandler: requireOwner }, async (request) =>
    service.scanPhone(db, countId(request), stocktakeScanPhoneSchema.parse(request.body)),
  );

  app.post("/api/v1/stocktake/:id/close", { preHandler: requireOwner }, async (request) =>
    service.closeCounting(db, countId(request)),
  );

  app.post("/api/v1/stocktake/:id/reopen", { preHandler: requireOwner }, async (request) =>
    service.reopenCounting(db, countId(request)),
  );

  app.get("/api/v1/stocktake/:id/review", async (request) => service.review(db, countId(request)));

  app.post("/api/v1/stocktake/:id/approve", { preHandler: requireOwner }, async (request) =>
    service.approve(db, countId(request), stocktakeApproveSchema.parse(request.body ?? {})),
  );

  app.post("/api/v1/stocktake/:id/cancel", { preHandler: requireOwner }, async (request) =>
    service.cancelCount(db, countId(request), stocktakeCancelSchema.parse(request.body ?? {})),
  );
}
