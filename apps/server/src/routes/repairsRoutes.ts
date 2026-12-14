import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  repairCancelSchema,
  repairPriceDecisionSchema,
  repairPriceRequestSchema,
  repairCreateSchema,
  repairDeliverSchema,
  repairDepositSchema,
  repairListSchema,
  repairPartSchema,
  repairStatusSchema,
  repairUpdateSchema,
} from "@cashier/shared";
import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as service from "../services/repairsService.js";
import { requestAuth, canWithContext } from "../auth/requestContext.js";
import { ALLOW_ALL_REPAIR_VIEWER, type RepairViewer } from "../services/repairsAccess.js";

type Guard = (request: FastifyRequest) => Promise<void>;
function param(request: FastifyRequest, name: "id" | "partId" | "reqId"): number {
  const value = Number((request.params as Record<string, string>)[name]);
  if (!Number.isInteger(value) || value < 1) throw Errors.invalidId();
  return value;
}

export function registerRepairsRoutes(
  app: FastifyInstance,
  deps: {
    db: Db;
    requireOwner: Guard;
    scope?: (request: FastifyRequest) =>
      | { userId: number | null; canViewAll: boolean }
      | undefined;
  },
): void {
  const { db, requireOwner, scope } = deps;
  const isOwner = async (request: FastifyRequest): Promise<boolean> => {
    try {
      await requireOwner(request);
      return true;
    } catch {
      return false;
    }
  };
  const viewerFor = (request: FastifyRequest): RepairViewer => {
    const ctx = requestAuth(request);
    if (!ctx) return ALLOW_ALL_REPAIR_VIEWER;
    return {
      isOwner: ctx.isOwnerSession || ctx.elevated,
      userId: ctx.userId,
      can: (permission: string) => canWithContext(ctx, permission as never),
    };
  };
  /** Owners get the full ticket; everyone else gets it without cost and profit. */
  const view = async (request: FastifyRequest, result: Record<string, unknown>) =>
    (await isOwner(request)) ? result : service.redactForStaff(result);

  app.get("/api/v1/repairs", async (request) => {
    const scopeInfo = scope?.(request);
    // No session while auth is enforced means no rows, not every row.
    const technicianScope =
      scopeInfo && !scopeInfo.canViewAll ? { userId: scopeInfo.userId } : undefined;
    return service.getRepairs(db, repairListSchema.parse(request.query), technicianScope, viewerFor(request));
  });
  app.get("/api/v1/repairs/stats", async (request) => {
    const viewer = scope?.(request);
    const technicianScope =
      viewer && !viewer.canViewAll ? { userId: viewer.userId } : undefined;
    return service.getRepairStats(db, repairListSchema.parse(request.query), technicianScope);
  });
  app.get("/api/v1/repairs/:id", async (request) =>
    view(request, service.getRepairById(db, param(request, "id"), viewerFor(request))),
  );
  app.post("/api/v1/repairs", async (request, reply) =>
    reply
      .status(201)
      .send(await view(request, service.createRepair(db, repairCreateSchema.parse(request.body)))),
  );
  app.post("/api/v1/repairs/:id/update", async (request) =>
    view(
      request,
      service.updateRepair(db, param(request, "id"), repairUpdateSchema.parse(request.body), viewerFor(request)),
    ),
  );
  app.post("/api/v1/repairs/:id/status", async (request) => {
    const body = repairStatusSchema.parse(request.body);
    const v = viewerFor(request);
    const technicianId = body.status === "in_progress" ? v.userId : undefined;
    return view(
      request,
      service.setRepairStatus(db, param(request, "id"), body.status, technicianId, v),
    );
  });
  app.post("/api/v1/repairs/:id/parts", async (request, reply) => {
    const body = repairPartSchema.parse(request.body);
    // Staff cannot set a cost: it would let them hide it or distort the profit.
    const input = (await isOwner(request)) ? body : { ...body, unit_cost: undefined };
    return reply
      .status(201)
      .send(await view(request, service.addRepairPart(db, param(request, "id"), input, viewerFor(request))));
  });
  // Putting a part back in stock is the owner's decision.
  app.post(
    "/api/v1/repairs/:id/parts/:partId/void",
    { preHandler: requireOwner },
    async (request) =>
      view(request, service.voidRepairPart(db, param(request, "id"), param(request, "partId"))),
  );
  app.post("/api/v1/repairs/:id/deposit", async (request, reply) =>
    reply
      .status(201)
      .send(
        await view(
          request,
          service.addRepairDeposit(db, param(request, "id"), repairDepositSchema.parse(request.body), viewerFor(request)),
        ),
      ),
  );
  app.post("/api/v1/repairs/:id/deliver", async (request) =>
    view(
      request,
      service.deliverRepair(db, param(request, "id"), repairDeliverSchema.parse(request.body ?? {}), viewerFor(request)),
    ),
  );
  app.post("/api/v1/repairs/:id/price-requests", async (request, reply) =>
    reply.status(201).send(
      await view(
        request,
        service.requestRepairPrice(db, param(request, "id"), repairPriceRequestSchema.parse(request.body)),
      ),
    ),
  );
  app.post("/api/v1/repairs/:id/price-requests/:reqId/decide", async (request) =>
    view(
      request,
      service.decideRepairPrice(
        db,
        param(request, "id"),
        param(request, "reqId"),
        repairPriceDecisionSchema.parse(request.body),
      ),
    ),
  );
  // Cancellation can refund cash and return parts: owner only.
  app.post(
    "/api/v1/repairs/:id/cancel",
    { preHandler: requireOwner },
    async (request) =>
      view(request, service.cancelRepair(db, param(request, "id"), repairCancelSchema.parse(request.body))),
  );
}
