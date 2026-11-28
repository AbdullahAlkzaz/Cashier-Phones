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
import * as auth from "./services/authService.js";
import {
  getPublicSettings,
  updateSettings,
} from "./services/settingsService.js";
import { audit } from "./services/auditService.js";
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
  sessions = new OwnerSessions(),
  localSetupToken,
  imageDir,
  authClock = Date.now,
}: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 1_000_000 });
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

  const requireOwner = async (req: FastifyRequest) => {
    if (!sessions.check(req.headers["x-owner-token"] as string | undefined))
      throw Errors.ownerRequired();
  };
  const isOwner = (req: FastifyRequest): boolean =>
    Boolean(sessions.check(req.headers["x-owner-token"] as string | undefined));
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
    const wait = sessions.lockedFor(client);
    if (wait) throw Errors.locked(wait);
    if (!(await auth.verifyOwnerPassword(db, password))) {
      const failure = sessions.recordFailure(client);
      audit(db, { action: "owner.unlock_failed", deviceName: deviceName(req) });
      throw Errors.badPassword(failure.remaining);
    }
    sessions.recordSuccess(client);
    const s = sessions.create();
    return { token: s.token, expires_in: s.expiresInSec };
  });

  app.post("/api/v1/owner/lock", async (req) => {
    sessions.revoke(req.headers["x-owner-token"] as string | undefined);
    return { ok: true };
  });

  app.post("/api/v1/owner/reset", async (req) => {
    const { recovery_code, new_password } = resetSchema.parse(req.body);
    const wait = sessions.lockedFor(req.ip);
    if (wait) throw Errors.locked(wait);
    try {
      const { recoveryCode } = await auth.resetPassword(
        db,
        recovery_code,
        new_password,
      );
      sessions.recordSuccess(req.ip);
      sessions.revokeAll();
      return { recovery_code: recoveryCode };
    } catch (e) {
      if (e instanceof AppError && e.code === "BAD_RECOVERY_CODE")
        sessions.recordFailure(req.ip);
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
  registerRepairsRoutes(app, { db, requireOwner });
  registerAccountsRoutes(app, { db, requireOwner, isOwner, deviceName });
  registerRecurringExpensesRoutes(app, { db, requireOwner, deviceName });
  registerPrintRoutes(app, { db, imageDir });
  registerLogoRoutes(app, { db, requireOwner, imageDir });

  const staffSessions = new UserSessions(db, authClock);
  registerAuthRoutes(app, {
    db,
    ownerSessions: sessions,
    staffSessions,
    requireOwner,
    deviceName,
    authClock,
  });

  return app;
}
