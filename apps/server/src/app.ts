import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import multipart from "@fastify/multipart";
import { ZodError } from "zod";
import {
  setupSchema,
  unlockSchema,
  resetSchema,
  updateSettingsSchema,
} from "@cashier/shared";
import { arabicZodMessage } from "./validationMessages.js";
import type { Db } from "./db/index.js";
import { AppError, Errors } from "./errors.js";
import { OwnerSessions } from "./auth/ownerSession.js";
import { createRequirePermission } from "./auth/permissionGuard.js";
import { registerRoutePermissions } from "./auth/routePermissions.js";
import * as auth from "./services/authService.js";
import {
  getPublicSettings,
  getSetting,
  updateSettings,
} from "./services/settingsService.js";
import { audit } from "./services/auditService.js";
import { DevicesService } from "./services/devicesService.js";
import { listUserPermissions } from "./repositories/authRepository.js";
import { can } from "@cashier/shared";
import { registerInventoryRoutes } from "./routes/inventoryRoutes.js";
import { registerPurchasesRoutes } from "./routes/purchasesRoutes.js";
import { registerSuppliersRoutes } from "./routes/suppliersRoutes.js";
import { registerSalesRoutes } from "./routes/salesRoutes.js";
import { registerReturnsRoutes } from "./routes/returnsRoutes.js";
import { registerRepairsRoutes } from "./routes/repairsRoutes.js";
import { registerAccountsRoutes } from "./routes/accountsRoutes.js";
import { registerRecurringExpensesRoutes } from "./routes/recurringExpensesRoutes.js";
import { registerPurchaseAttachmentRoutes } from "./routes/purchaseAttachmentRoutes.js";
import { registerPrintRoutes } from "./routes/printRoutes.js";
import { registerLogoRoutes } from "./routes/logoRoutes.js";
import { registerAuthRoutes } from "./routes/authRoutes.js";
import { UserSessions } from "./services/userSessionsService.js";

export interface AppDeps {
  db: Db;
  sessions?: OwnerSessions;
  localSetupToken?: string;
  imageDir?: string;
  authClock?: () => number;
}

const isLoopback = (ip: string) =>
  ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
// /setup is public here only so the route itself can answer precisely (loopback-only + once-only).
const PUBLIC_PATHS = new Set([
  "/api/v1/health",
  "/api/v1/setup/status",
  "/api/v1/setup",
]);
const deviceName = (req: FastifyRequest): string | undefined => {
  const raw = String(req.headers["x-device-name"] ?? "").slice(0, 120);
  try {
    return decodeURIComponent(raw).slice(0, 40) || undefined;
  } catch {
    return undefined;
  }
};

const hasLocalToken = (
  request: FastifyRequest,
  localSetupToken?: string,
): boolean => {
  const supplied = request.headers["x-cashier-local-token"];
  return (
    typeof supplied === "string" &&
    localSetupToken !== undefined &&
    supplied === localSetupToken
  );
};

export async function buildApp({
  db,
  sessions,
  localSetupToken,
  imageDir,
  authClock = Date.now,
}: AppDeps): Promise<FastifyInstance> {
  // An injected session keeps tests deterministic; production reads auto_lock_minutes live.
  const ownerSessions = sessions ?? new OwnerSessions(authClock, () => auth.autoLockMs(db));
  const staffSessions = new UserSessions(db, authClock);
  const authDevices = new DevicesService(db, authClock);
  const staffSession = (req: FastifyRequest) => {
    if (getSetting(db, "auth_enforced") !== "1") return null;
    try {
      const device = authDevices.resolve(req.headers["x-device-token"] as string | undefined);
      const session = staffSessions.resolve(
        req.headers["x-session-token"] as string | undefined,
        device.id,
      );
      return { device, session };
    } catch {
      return null;
    }
  };
  /** Server-side technician scope; inert while auth_enforced = 0. */
  const repairScope = (req: FastifyRequest) => {
    const found = staffSession(req);
    if (!found) return undefined;
    if (found.session.user_id === null) return { userId: null, canViewAll: true };
    return {
      userId: found.session.user_id,
      canViewAll: can(listUserPermissions(db, found.session.user_id), "view.repairs.all"),
    };
  };
  const app = Fastify({ logger: false, bodyLimit: 1_000_000 });
  registerRoutePermissions(app);
  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(multipart, {
    limits: { fileSize: 10 * 1024 * 1024, files: 5, fields: 2 },
  });
  await app.register(cors, {
    origin: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "content-type",
      "authorization",
      "x-access-key",
      "x-owner-token",
      "x-device-name",
      "x-cashier-local-token",
    ],
  });

  // Errors: { code, message_ar, details?, fields? } — أخطاء Zod: { code: "VALIDATION", message_ar, fields: [{ path, message_ar }] }
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof AppError)
      return reply
        .status(err.status)
        .send({
          code: err.code,
          message_ar: err.messageAr,
          ...(err.details ? { details: err.details } : {}),
          ...(err.field ? { fields: [{ path: err.field, message_ar: err.messageAr }] } : {}),
        });
    if (err instanceof ZodError) {
      const fields = err.issues.map((issue) => ({
        path: (issue.path ?? []).map((p) => String(p)).join("."),
        message_ar: arabicZodMessage(issue.message),
      }));
      return reply
        .status(400)
        .send({
          code: "VALIDATION",
          message_ar: fields[0]?.message_ar ?? "بيانات غير صحيحة",
          fields,
        });
    }
    console.error("Cashier API error", {
      name: err instanceof Error ? err.name : "UnknownError",
      message: err instanceof Error ? err.message : String(err),
      method: _req.method,
      url: _req.url.split("?")[0],
    });
    return reply
      .status(500)
      .send({ code: "INTERNAL", message_ar: "حدث خطأ غير متوقع" });
  });

  // LAN access: loopback (the Cashier PC itself) is trusted; other devices need the LAN key.
  app.addHook("onRequest", async (req) => {
    const path = req.url.split("?")[0]!;
    if (
      !path.startsWith("/api/v1") ||
      PUBLIC_PATHS.has(path) ||
      isLoopback(req.ip) ||
      hasLocalToken(req, localSetupToken)
    )
      return;
    if (!auth.isSetup(db)) throw Errors.notSetup();
    if (
      !auth.lanKeyMatches(db, req.headers["x-access-key"] as string | undefined)
    )
      throw Errors.badLanKey();
  });

  app.addHook("preHandler", createRequirePermission(db));

  const requireOwner = async (req: FastifyRequest) => {
    if (!ownerSessions.check(req.headers["x-owner-token"] as string | undefined))
      throw Errors.ownerRequired();
  };
  const isOwner = (req: FastifyRequest): boolean =>
    Boolean(ownerSessions.check(req.headers["x-owner-token"] as string | undefined));
  const isStaff = (req: FastifyRequest): boolean => {
    const found = staffSession(req);
    return found?.session.user_id !== null && found?.session.user_id !== undefined;
  };
  const requireExpense = async (req: FastifyRequest) => {
    if (getSetting(db, "auth_enforced") !== "1") return requireOwner(req);
    const found = staffSession(req);
    if (!found) throw Errors.permissionRequired();
    if (found.session.user_id === null) return;
    if (!can(listUserPermissions(db, found.session.user_id), "action.expense.create"))
      throw Errors.permissionRequired();
  };
  const requireOwnerIfPriceChange = async (req: FastifyRequest) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if ("cost_price" in body || "sale_price" in body) await requireOwner(req);
  };

  app.get("/api/v1/health", async () => ({ ok: true }));
  app.get("/api/v1/setup/status", async () => ({ is_setup: auth.isSetup(db) }));

  app.post("/api/v1/setup", async (req, reply) => {
    if (!isLoopback(req.ip) && !hasLocalToken(req, localSetupToken))
      throw Errors.localOnly();
    const body = setupSchema.parse(req.body);
    try {
      const { recoveryCode, lanKey } = await auth.setupOwner(
        db,
        body.password,
        body.shop_name,
      );
      // Shown ONCE. Never retrievable again.
      return reply
        .status(201)
        .send({ recovery_code: recoveryCode, lan_access_key: lanKey });
    } catch (error) {
      if (error instanceof AppError) throw error;
      console.error("Cashier initial setup failed", {
        name: error instanceof Error ? error.name : "UnknownError",
        message: error instanceof Error ? error.message : String(error),
        method: req.method,
        url: req.url.split("?")[0],
      });
      throw Errors.setupFailed();
    }
  });

  app.post("/api/v1/owner/unlock", async (req) => {
    const { password } = unlockSchema.parse(req.body);
    const client = req.ip;
    const wait = ownerSessions.lockedFor(client);
    if (wait) throw Errors.locked(wait);
    if (!(await auth.verifyOwnerPassword(db, password))) {
      const failure = ownerSessions.recordFailure(client);
      audit(db, { action: "owner.unlock_failed", deviceName: deviceName(req) });
      throw Errors.badPassword(failure.remaining);
    }
    ownerSessions.recordSuccess(client);
    const s = ownerSessions.create();
    return { token: s.token, expires_in: s.expiresInSec };
  });

  app.post("/api/v1/owner/lock", async (req) => {
    ownerSessions.revoke(req.headers["x-owner-token"] as string | undefined);
    return { ok: true };
  });

  app.post("/api/v1/owner/reset", async (req) => {
    const { recovery_code, new_password } = resetSchema.parse(req.body);
    const wait = ownerSessions.lockedFor(req.ip);
    if (wait) throw Errors.locked(wait);
    try {
      const { recoveryCode } = await auth.resetPassword(
        db,
        recovery_code,
        new_password,
      );
      ownerSessions.recordSuccess(req.ip);
      ownerSessions.revokeAll();
      return { recovery_code: recoveryCode };
    } catch (e) {
      if (e instanceof AppError && e.code === "BAD_RECOVERY_CODE")
        ownerSessions.recordFailure(req.ip);
      throw e;
    }
  });

  app.get("/api/v1/settings", async () => getPublicSettings(db));

  app.put("/api/v1/settings", { preHandler: requireOwner }, async (req) => {
    const changes = updateSettingsSchema.parse(req.body);
    const diff = updateSettings(db, changes);
    if (Object.keys(diff).length)
      audit(db, {
        action: "settings.update",
        deviceName: deviceName(req),
        before: Object.fromEntries(
          Object.entries(diff).map(([k, v]) => [k, v.before]),
        ),
        after: Object.fromEntries(
          Object.entries(diff).map(([k, v]) => [k, v.after]),
        ),
      });
    return getPublicSettings(db);
  });

  registerInventoryRoutes(app, {
    db,
    requireOwnerIfPriceChange,
    requireOwner,
    imageDir,
  });
  registerPurchasesRoutes(app, { db, requireOwner, isOwner });
  registerSuppliersRoutes(app, { db, requireOwner });
  registerPurchaseAttachmentRoutes(app, { db, requireOwner, imageDir });
  registerSalesRoutes(app, db);
  registerReturnsRoutes(app, { db, requireOwner, isOwner });
  registerRepairsRoutes(app, { db, requireOwner, scope: repairScope });
  registerAccountsRoutes(app, { db, requireOwner, requireExpense, isOwner, isStaff, deviceName });
  registerRecurringExpensesRoutes(app, { db, requireOwner, deviceName });
  registerPrintRoutes(app, { db, imageDir, requireOwner });
  registerLogoRoutes(app, { db, requireOwner, imageDir });

  registerAuthRoutes(app, {
    db,
    ownerSessions,
    staffSessions,
    requireOwner,
    deviceName,
    authClock,
  });

  return app;
}
